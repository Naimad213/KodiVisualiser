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
    });
  });

  it("reads KodiPursuit's AutoTemplate", () => {
    const result = read(`
/**
 * A beginner autonomous for either robot (Pinpoint or two dead wheels + IMU; the choice is the {@code .localizer(...)} line in {@link MyRobot}).
 * lasts, and changes {@code step} when it is done. Units are millimetres and degrees; the robot starts at (0, 0) facing 0.
 */
@Autonomous(name = "Kodi Auto", group = "Kodi")
public class AutoTemplate extends LinearOpMode {
    private enum Step { GO_TO_PICKUP, WAIT_FOR_PIECE, GO_TO_SCORE, RELEASE, DONE }

    @Override
    public void runOpMode() {
            Step step = Step.GO_TO_PICKUP;
            if (opModeIsActive()) bot.follower.goTo(600, 600, 90).execute();

                switch (step) {
                    case GO_TO_PICKUP:
                        if (bot.near(600, 600, 150)) bot.intake.collect();
                        break;

                    case WAIT_FOR_PIECE:
                        if (timer.seconds() > 1.5) {
                            bot.intake.stop();
                            bot.follower.goTo(0, 1200, 0).execute();
                            step = Step.GO_TO_SCORE;
                        }
                        break;
                }
    }
}`);
    expect(result.waypoints).toEqual([
      { x: 600, y: 600, heading: 90 },
      { x: 0, y: 1200, heading: 0 },
    ]);
    expect(result.start).toBeUndefined();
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
