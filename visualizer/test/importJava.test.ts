import { describe, expect, it } from "vitest";
import { exportJava } from "../src/planner/export";
import { importJava } from "../src/planner/importJava";
import { createDefaultPath, MAX_FILE_BYTES, MAX_WAYPOINTS, type PathDoc } from "../src/planner/model";
import { AppState } from "../src/view/app.svelte";

const read = (source: string) => {
  const result = importJava(source);
  if (!result.ok) throw new Error(result.error);
  return result;
};

const errorOf = (source: string) => {
  const result = importJava(source);
  if (result.ok) throw new Error("this should not import");
  return result.error;
};

/** Lines of KodiPursuit's templates/AutoTemplate.java as they are, without its imports and long comment. */
const AUTO_TEMPLATE = `
@Disabled
@Autonomous(name = "Kodi Auto", group = "Kodi")
public class AutoTemplate extends LinearOpMode {
    private enum Step { GO_TO_PICKUP, WAIT_FOR_PIECE, GO_TO_SCORE, RELEASE, DONE }

    @Override
    public void runOpMode() {
        MyRobot bot = new MyRobot(hardwareMap, telemetry);
        ElapsedTime timer = new ElapsedTime();
        try {
            while (opModeInInit()) {
                bot.initLoop();
            }

            Step step = Step.GO_TO_PICKUP;
            if (opModeIsActive()) bot.kodiPursuit.goTo(600, 600, 90).execute();

            while (opModeIsActive() && step != Step.DONE) {
                bot.update();

                if (bot.kodiPursuit.status() == PathStatus.NOT_TUNED) continue;

                switch (step) {
                    case GO_TO_PICKUP:
                        if (bot.near(600, 600, 150)) bot.intake.collect();
                        if (bot.kodiPursuit.finished()) {
                            timer.reset();
                            step = Step.WAIT_FOR_PIECE;
                        }
                        break;

                    case WAIT_FOR_PIECE:
                        if (timer.seconds() > 1.5) {
                            bot.intake.stop();
                            bot.kodiPursuit.goTo(0, 1200, 0).execute();
                            step = Step.GO_TO_SCORE;
                        }
                        break;

                    case GO_TO_SCORE:
                        if (bot.kodiPursuit.finished()) {
                            bot.intake.eject();
                            timer.reset();
                            step = Step.RELEASE;
                        }
                        break;

                    case RELEASE:
                        if (timer.seconds() > 0.8) {
                            bot.intake.stop();
                            step = Step.DONE;
                        }
                        break;

                    case DONE:
                        break;
                }
            }
        } finally {
            bot.shutdown();
        }
    }
}
`;

describe("importing Java", () => {
  it("reads chained calls and separate statements in source order", () => {
    const result = read(`
      follower.goTo(600, 600, 90)
              .goTo(0, 1200)
              .execute();
      if (ready) bot.follower . goTo (
          -5,
          10,
          -90
      ).execute();
    `);
    expect(result.waypoints).toEqual([
      { x: 600, y: 600, heading: 90 },
      { x: 0, y: 1200, heading: null },
      { x: -5, y: 10, heading: -90 },
    ]);
    expect("start" in result).toBe(false);
  });

  it.each([
    ["KodiVisualizer.startAt(900, 300.5, -90);", { x: 900, y: 300.5, heading: -90 }],
    ["builder(map).startPose(1, 2, 3).build();", { x: 1, y: 2, heading: 3 }],
    ["a.startPose(1, 2, 3); KodiVisualizer.startAt(4, 5, 6);", { x: 4, y: 5, heading: 6 }],
    ["KodiVisualizer.startAt(4, 5, 6); a.startPose(1, 2, 3);", { x: 1, y: 2, heading: 3 }],
  ])("takes the last start pose: %s", (code, start) => {
    expect(read(`${code} f.goTo(1, 2);`).start).toEqual(start);
  });

  it("ignores comments, strings and characters", () => {
    const result = read(`
      // f.goTo(1, 1);
      /* f.goTo(2, 2);
         KodiVisualizer.startAt(X, Y, Z); */
      log("// not a comment"); f.goTo(3, 3);
      log("a \\" quote f.goTo(4, 4) /*"); f.goTo(5, /* right */ 5 // forward
      );
      char q = '"'; f.goTo(6, 6); char r = '\\''; f.goTo(7, 7);
      String block = """
        "f.goTo(8, 8)" // still text
        """; f.goTo(9, 9);
    `);
    expect(result.waypoints.map((w) => w.x)).toEqual([3, 5, 6, 7, 9]);
  });

  it("matches whole names only", () => {
    const others = "myGoTo(1, 1); goToTarget(2, 2); $goTo(3, 3); _goTo(4, 4); restartAt(1, 2, 3); startPose(1, 2, 3);";
    const result = read(`${others} f.goTo(5, 5);`);
    expect(result.waypoints).toEqual([{ x: 5, y: 5, heading: null }]);
    expect(result.start).toBeUndefined();
    expect(errorOf(others)).toMatch(/no goTo/i);
  });

  it.each([
    ["-5", -5],
    ["- 5", -5],
    ["+ 5", 5],
    [".5", 0.5],
    ["5.", 5],
    ["-.25", -0.25],
    ["1e3", 1000],
    ["1.5E-2", 0.015],
    ["1e+3", 1000],
    ["1_000", 1000],
    ["1_0.2_5", 10.25],
    ["12f", 12],
    ["12.5F", 12.5],
    ["12d", 12],
    ["1e2D", 100],
    ["0", 0],
    ["0.5", 0.5],
    ["-0.0", 0],
  ])("reads the number %s", (text, value) => {
    expect(read(`f.goTo(${text}, 1);`).waypoints[0].x).toBe(value);
  });

  it.each([
    "AutoPoints.X",
    "2 * 300",
    "x",
    "Double.NaN",
    "-x",
    "- -5",
    "(5)",
    "Math.max(1, 2)",
    "1 2",
    "_1",
    "1_",
    "1_.5",
    "1e999",
    "0x10",
    // Java reads this as octal, so 0600 would be 384.
    "0600",
    '"5"',
    "'5'",
    ".",
    "5ff",
  ])("refuses the argument %s", (argument) => {
    const error = errorOf(`f.goTo(1, 2);\n\nf.goTo(10, ${argument});`);
    expect(error).toContain("goTo");
    expect(error).toContain(argument);
    expect(error).toContain("line 3");
  });

  it("keeps line numbers right after comments and strings", () => {
    expect(errorOf('/* a\n b */\r\nlog("""\n x\n """);\n// c\nf.goTo(1,\n  SPOT);')).toContain("line 8");
  });

  it("refuses a start pose that is not plain numbers", () => {
    const error = errorOf("f.goTo(1, 2);\nKodiVisualizer.startAt(START_X, 2, 3);");
    expect(error).toMatch(/startAt/);
    expect(error).toContain("START_X");
    expect(error).toContain("line 2");
    expect(errorOf("b.startPose(1, 2, H); f.goTo(1, 2);")).toMatch(/startPose/);
  });

  it.each([
    ["f.goTo();", "goTo"],
    ["f.goTo(1);", "goTo"],
    ["f.goTo(1, 2, 3, 4);", "goTo"],
    ["f.goTo(1, );", "goTo"],
    ["f.goTo(1,, 2);", "goTo"],
    ["f.goTo(1, 2); V.startAt(1, 2);", "startAt"],
    ["f.goTo(1, 2); b.startPose(1, 2, 3, 4);", "startPose"],
  ])("refuses the wrong arguments in %s", (source, call) => {
    const error = errorOf(source);
    expect(error).toContain(call);
    expect(error).toContain("line 1");
  });

  it("ignores method declarations, but not calls inside them", () => {
    const declarations = `
      public abstract KodiPursuit goTo(double x, double y);
      @Override public KodiPursuit goTo(final double x, @NonNull Double y, double theta) { return this; }
      static void startAt(double xMm, double yMm, double headingDegrees) { }
      void goTo() { }
    `;
    expect(errorOf(declarations)).toMatch(/no goTo/i);
    expect(read(`${declarations} f.goTo(1, 2);`).waypoints).toHaveLength(1);
    expect(errorOf("K goTo(double x, double y) { return goTo(x, y, 0); }")).toContain('"x"');
  });

  it("refuses text that is cut off", () => {
    expect(errorOf("f.goTo(1, 2);\nf.goTo(3, 4")).toContain("line 2");
    expect(errorOf("f.goTo(1, 2);\n/* f.goTo(3, 4);")).toContain("line 2");
    expect(errorOf('f.goTo(1, 2);\nlog("a); f.goTo(3, 4);\nf.goTo(5, 6);')).toContain("line 2");
  });

  it("refuses a string literal with a trailing backslash before a newline", () => {
    expect(errorOf('f.goTo(1, 2);\nlog("foo\\\n");\nf.goTo(3, 4);')).toContain("line 2");
    expect(errorOf('f.goTo(1, 2);\nlog("foo\\\r\n");\nf.goTo(3, 4);')).toContain("line 2");
    expect(errorOf("f.goTo(1, 2);\nchar c = '\\\n';\nf.goTo(3, 4);")).toContain("line 2");
  });

  it("says when there is nothing to import", () => {
    expect(errorOf("")).toMatch(/no goTo/i);
    expect(errorOf("KodiVisualizer.startAt(1, 2, 3);")).toMatch(/no goTo/i);
  });

  it("has the same limits as path files", () => {
    const call = "f.goTo(1, 2);\n";
    expect(read(call.repeat(MAX_WAYPOINTS)).waypoints).toHaveLength(500);
    expect(errorOf(call.repeat(MAX_WAYPOINTS + 1))).toContain("500");
    expect(read(call.padEnd(MAX_FILE_BYTES)).waypoints).toHaveLength(1);
    expect(errorOf(call.padEnd(MAX_FILE_BYTES + 1))).toMatch(/too large|too long/);
  });

  const custom: PathDoc = {
    ...createDefaultPath(),
    start: { x: 1422.5, y: 203.125, heading: -45.5 },
    waypoints: [
      { x: -600.25, y: 0, heading: 90 },
      { x: 0.123, y: -1200, heading: null },
      { x: 0.0004, y: 3_000_000_000, heading: -179.9 },
    ],
  };

  it.each([
    ["default", createDefaultPath()],
    ["negative and decimal", custom],
  ])("reads back the exported %s path", (_name, doc) => {
    expect(importJava(exportJava(doc, true))).toEqual({
      ok: true,
      start: doc.start,
      waypoints: doc.waypoints,
      warnings: [],
    });
  });

  it("reads KodiPursuit's AutoTemplate without a warning", () => {
    const result = read(AUTO_TEMPLATE);
    expect(result.waypoints).toEqual([
      { x: 600, y: 600, heading: 90 },
      { x: 0, y: 1200, heading: 0 },
    ]);
    expect(result.start).toBeUndefined();
    expect(result.warnings).toEqual([]);
  });
});

describe("warning about code that is not one path", () => {
  const warningsOf = (...lines: string[]) => read(lines.join("\n")).warnings;

  const LOOP = "is in a loop: it runs more than once in the robot code, but was imported once.";
  const BRANCH = "are in an if and its else: only one side runs each time, but both were imported.";

  it.each([
    ["a plain chain", ["V.startAt(1, 2, 3);", "f.goTo(1, 2)", "  .goTo(3, 4)", "  .execute();"]],
    ["an if without an else", ["if (ready) f.goTo(1, 2);", "f.goTo(3, 4);"]],
    ["an else with no goTo", ["if (a) { f.goTo(1, 2); } else { stop(); }", "f.goTo(3, 4);"]],
    ["two separate ifs", ["if (a) f.goTo(1, 2);", "if (b) f.goTo(3, 4); else stop();"]],
    ["a loop around other code", ["for (int i = 0; i < 3; i++) wait(i);", "f.goTo(1, 2);", "do { x(); } while (y);", "f.goTo(3, 4);"]],
    ["a loop in a comment or text", ['// for (;;) {', 'log("for (;;) {"); f.goTo(1, 2);']],
    ["names that hold a keyword", ["format(1); doIt(); whileIdle(); f.goTo(1, 2);"]],
    ["a lambda and an anonymous class beside it", ["void a() {", "run(() -> { x(); });", "run(new R(1) { int z; });", "f.goTo(1, 2);", "}"]],
    ["the same start twice", ["b.startPose(1, 2, 3);", "V.startAt(1, 2, 3);", "f.goTo(1, 2);"]],
  ])("says nothing for %s", (_name, lines) => {
    expect(warningsOf(...lines)).toEqual([]);
  });

  it.each([
    "opModeIsActive()",
    "opModeIsActive() && step != Step.DONE",
    "step < 3 && this.opModeIsActive()",
    "opModeIsActive() && (a || b)",
    "!isStopRequested()",
    "!isStarted() && !isStopRequested()",
    "opModeInInit()",
  ])("takes while (%s) as the OpMode loop", (condition) => {
    expect(warningsOf(`while (${condition}) { if (a) { f.goTo(1, 2); } }`)).toEqual([]);
  });

  it.each([
    "i < 3",
    "true",
    "!opModeIsActive()",
    "isStopRequested()",
    "opModeIsActive() || i < 3",
  ])("takes while (%s) as a loop", (condition) => {
    expect(warningsOf(`while (${condition}) {`, "f.goTo(1, 2);", "}")).toEqual([`Line 2 ${LOOP}`]);
  });

  it.each([
    ["for with braces", ["for (int i = 0; i < 3; i++) {", "  f.goTo(1, 2);", "}"]],
    ["for without braces", ["for (int i = 0; i < 3; i++)", "  f.goTo(1, 2);", "f.goTo(3, 4);"]],
    ["for each", ["for (Spot s : spots) if (s.free) {", "  f.goTo(1, 2);", "}"]],
    ["do", ["do {", "  f.goTo(1, 2);", "} while (opModeIsActive());", "f.goTo(3, 4);"]],
    ["do without braces", ["do", "  f.goTo(1, 2);", "while (x);", "f.goTo(3, 4);"]],
    ["the OpMode loop inside a for", ["for (;;) while (opModeIsActive()) {", "  f.goTo(1, 2);", "}"]],
    ["a for that is cut off", ["for (;;) {", "  f.goTo(1, 2);"]],
  ])("names the line in a loop: %s", (_name, lines) => {
    expect(warningsOf(...lines)).toContain(`Line 2 ${LOOP}`);
  });

  it("names every line in loops once", () => {
    expect(warningsOf("for (;;) {", "f.goTo(1, 2).goTo(3, 4);", "f.goTo(5, 6);", "}", "while (x) f.goTo(7, 8);")).toEqual([
      "Lines 2, 3 and 5 are in a loop: they run more than once in the robot code, but were imported once.",
    ]);
    const many = Array.from({ length: 20 }, () => "f.goTo(1, 2);");
    expect(warningsOf("for (;;) {", ...many, "}")[0]).toContain("Lines 2, 3, 4, 5, 6 and 15 more are in a loop");
  });

  it.each([
    ["with braces", ["if (left) {", "  f.goTo(1, 2);", "} else {", "  f.goTo(3, 4);", "}"]],
    ["without braces", ["if (left)", "  f.goTo(1, 2);", "else", "  f.goTo(3, 4);"]],
    ["with else if", ["if (left) {", "  f.goTo(1, 2);", "} else if (right) {", "  f.goTo(3, 4);", "}"]],
    ["past a switch and a try", ["if (left) switch (x) { case 1:", "  f.goTo(1, 2); }", "else try { x(); } finally {", "  f.goTo(3, 4); }"]],
  ])("names both sides of an if and its else %s", (_name, lines) => {
    expect(warningsOf(...lines, "f.goTo(5, 6);")).toEqual([`Lines 2 and 4 ${BRANCH}`]);
  });

  it("names a chain of three once, and the inner if of a dangling else", () => {
    expect(warningsOf("if (a) f.goTo(1, 2);", "else if (b) f.goTo(3, 4);", "else f.goTo(5, 6);")).toEqual([
      "Lines 1, 2 and 3 are in an if and its else: only one side runs each time, but all were imported.",
    ]);
    expect(warningsOf("if (a)", "if (b) f.goTo(1, 2);", "else f.goTo(3, 4);", "f.goTo(5, 6);")).toEqual([
      `Lines 2 and 3 ${BRANCH}`,
    ]);
  });

  it("reads one line with both sides", () => {
    expect(warningsOf("if (a) f.goTo(1, 2); else f.goTo(3, 4);")).toEqual([
      "Line 1 has goTo calls in an if and its else: only one side runs each time, but both were imported.",
    ]);
  });

  it("names the methods, and which of several starts was used", () => {
    const code = [
      "class Auto {",
      "  void left() throws InterruptedException {",
      "    V.startAt(1, 2, 3);",
      "    f.goTo(1, 2);",
      "  }",
      "  public void right(int a) {",
      "    V.startAt(4, 5, 6);",
      "    f.goTo(3, 4);",
      "    f.goTo(5, 6);",
      "  }",
      "}",
    ];
    expect(warningsOf(...code)).toEqual([
      "There are goTo calls in more than one method: left (line 4), right (lines 8 and 9). They were joined into one path.",
      "There are different start poses on lines 3 and 7. The last one was used: 4, 5, 6° on line 7.",
    ]);
  });

  it("says when brackets do not pair up", () => {
    const text = (line: number) =>
      `The brackets on line ${line} do not pair up, so a loop or an else may have been missed. Check the list.`;
    expect(warningsOf("  f.goTo(1, 2);", "} else {", "  f.goTo(3, 4);", "}")).toEqual([text(2)]);
    expect(warningsOf("f.goTo(1, 2);", "void a() {", "x();")).toEqual([text(2)]);
    expect(warningsOf("f.goTo(1, 2);", "if (a {", "}")).toEqual([text(2)]);
  });

  it("stays quick on long and deeply nested code", () => {
    const began = performance.now();
    for (const part of ["if(a)", "{", "}", "(", "for(;;){", "if(a)b;else ", "startAt(1,2,3);"]) {
      importJava(`f.goTo(1, 2);${part.repeat(Math.floor(500_000 / part.length))}`);
    }
    expect(performance.now() - began).toBeLessThan(5000);
  });
});

describe("importing into the plan", () => {
  it("is one undo step and keeps what the code does not have", () => {
    const app = new AppState();
    const before = app.project.doc;
    app.select(2);
    app.playback.percent = 50;
    app.importPath(read("f.goTo(1, 2).goTo(3, 4);"));
    expect(app.project.doc).toEqual({
      ...before,
      waypoints: [
        { x: 1, y: 2, heading: null },
        { x: 3, y: 4, heading: null },
      ],
    });
    expect(app.selected).toBe(0);
    expect(app.playback.percent).toBe(0);
    app.project.undo();
    expect(app.project.doc).toBe(before);
    expect(app.project.canUndo).toBe(false);
  });

  it("takes the start pose when the code has one", () => {
    const app = new AppState();
    app.importPath(read("V.startAt(5, 6, 7); f.goTo(1, 2);"));
    expect(app.project.doc.start).toEqual({ x: 5, y: 6, heading: 7 });
  });
});
