import { describe, expect, it } from "vitest";
import {
  javaClass,
  javaLines,
  javaStatement,
  javaTarget,
  setConstantsJava,
  type Change,
} from "../src/live/changes";
import type { SavedEdit } from "../src/live/savedEdits";
import type { ConfigField, ConfigGroup, FieldType, WireValue } from "../src/protocol/messages";

const field = (path: string[], type: FieldType, value: WireValue = null): ConfigField => ({
  id: `a.b.Drive/${path.join("/")}`,
  path,
  type,
  value,
});
const drive: ConfigGroup = {
  id: "a.b.Drive",
  name: "Drive tuning",
  fields: [field(["kP"], "double"), field(["gear"], "int"), field(["positions", "2"], "int")],
};
const change = (f: ConfigField, value: WireValue, group = drive): Change => ({
  group,
  field: f,
  initial: null,
  value,
});

describe("Java for changed values", () => {
  it("names the class and the path as source does", () => {
    expect(javaClass(drive)).toBe("Drive");
    expect(javaClass({ ...drive, id: "org.x.Outer$Inner" })).toBe("Outer.Inner");
    expect(javaTarget(drive, drive.fields[0])).toBe("Drive.kP");
    expect(javaTarget(drive, drive.fields[2])).toBe("Drive.positions[2]");
    expect(javaTarget(drive, field(["pid", "kP"], "double"))).toBe("Drive.pid.kP");
  });

  it("writes literals of each type", () => {
    const line = (type: FieldType, value: WireValue) =>
      javaStatement(change(field(["v"], type), value));
    expect(line("boolean", true)).toBe("Drive.v = true;");
    expect(line("int", 5)).toBe("Drive.v = 5;");
    expect(line("long", "9007199254740993")).toBe("Drive.v = 9007199254740993L;");
    expect(line("float", 0.5)).toBe("Drive.v = 0.5f;");
    expect(line("double", 0.25)).toBe("Drive.v = 0.25;");
    expect(line("double", "Infinity")).toBe("Drive.v = Double.POSITIVE_INFINITY;");
    expect(line("float", "-Infinity")).toBe("Drive.v = Float.NEGATIVE_INFINITY;");
    expect(line("double", "NaN")).toBe("Drive.v = Double.NaN;");
    expect(line("string", 'say "hi"\n')).toBe('Drive.v = "say \\"hi\\"\\n";');
    expect(line("string", "a\0" + "7")).toBe('Drive.v = "a\\0007";');
    expect(line("string", null)).toBe("Drive.v = null;");
    expect(line("enum", "LEFT")).toBe("// Drive.v: set to LEFT (write it as EnumClass.LEFT)");
  });

  it("writes a whole double past the int range so that Java reads it", () => {
    const line = (value: number) => javaStatement(change(field(["v"], "double"), value));
    expect(line(2147483647)).toBe("Drive.v = 2147483647;");
    expect(line(3000000000)).toBe("Drive.v = 3000000000.0;");
    expect(line(-3000000000)).toBe("Drive.v = -3000000000.0;");
    expect(line(1e21)).toBe("Drive.v = 1e+21;");
  });

  it("joins one line per change", () => {
    expect(
      javaLines([change(drive.fields[0], 1.5), change(drive.fields[1], 3)]),
    ).toBe("Drive.kP = 1.5;\nDrive.gear = 3;");
  });

  it("blocks Java code injection via malformed types, identifiers, or enum newlines", () => {
    const evilGroup: ConfigGroup = { id: "a.Drive;Runtime.exec()", name: "Drive", fields: [] };
    expect(javaClass(evilGroup)).not.toContain(";");
    expect(javaClass(evilGroup)).not.toContain("(");
    expect(javaStatement(change(field(["v"], "double"), "toString"))).toBe("Drive.v = 0.0;");
    expect(javaStatement(change(field(["v"], "long"), "1;System.exit(0)"))).toBe("Drive.v = 0L;");
    expect(javaStatement(change(field(["v"], "enum"), "A\nRuntime.getRuntime();"))).not.toContain("\n");
  });
});

describe("Java for setConstants()", () => {
  const KODI = "org.firstinspires.ftc.teamcode.kodi.utils.KodiConfig";
  const INTAKE = "org.firstinspires.ftc.teamcode.RobotConfig$IntakeConstants";
  const row = (groupId: string, name: string, value: SavedEdit["value"], type: FieldType = "double"): SavedEdit => ({
    id: `${groupId}/${name}`,
    groupId,
    groupName: groupId.slice(groupId.lastIndexOf(".") + 1),
    path: name.split("/"),
    type,
    first: null,
    value,
    savedAt: 1,
  });
  const rows = (values: Record<string, SavedEdit["value"]>) =>
    Object.entries(values).map(([name, value]) => row(KODI, name, value));
  const live = (values: Record<string, WireValue>) =>
    new Map(Object.entries(values).map(([name, value]) => [`${KODI}/${name}`, value]));
  const text = (...lines: string[]) => lines.join("\n");

  it("writes a full KodiConfig as the two calls and the plain lines", () => {
    const full = rows({
      TICKS_PER_MM: 19.894, targetR: 350, targetT: 1.5,
      hV: 0.7, hA: 1, hBr: 300, vV: 0.8, vA: 2, vBr: 310, rV: 0.3, rA: 0.5, rBr: 30,
      toleranceXY: 20, toleranceR: 3, timeoutSec: 10, kalmanQ: 0.1, kalmanR: 1,
      glideDecelFwd: 2000, glideDecelStrafe: 3000,
    });
    expect(setConstantsJava(full, new Map())).toBe(text(
      "KodiConfig.applyPursuitConstants(",
      "        0.7, 1, 300,",
      "        0.8, 2, 310,",
      "        0.3, 0.5, 30);",
      "KodiConfig.applyTolerance(20, 3, 350, 1.5);",
      "KodiConfig.TICKS_PER_MM = 19.894;",
      "KodiConfig.timeoutSec = 10;",
      "KodiConfig.kalmanQ = 0.1;",
      "KodiConfig.kalmanR = 1;",
      "KodiConfig.glideDecelFwd = 2000;",
      "KodiConfig.glideDecelStrafe = 3000;",
    ));
  });

  it("fills the other arguments with the live values", () => {
    const values = live({ hV: 0.7, hA: 1, hBr: 300, vV: 0.7, vA: 1, vBr: 300, rV: 0.3, rA: 0.5, rBr: 30, targetR: 350 });
    expect(setConstantsJava(rows({ vV: 0.9 }), values)).toBe(text(
      "KodiConfig.applyPursuitConstants(",
      "        0.7, 1, 300,",
      "        0.9, 1, 300,",
      "        0.3, 0.5, 30);",
    ));
    expect(setConstantsJava(rows({ toleranceR: 2 }), values)).toBe(text(
      "// 0 keeps the value the robot has: the app has not seen toleranceXY, targetT.",
      "KodiConfig.applyTolerance(0, 2, 350, 0);",
    ));
  });

  it("falls back on the last numbers seen, but not before a live one or a row", () => {
    const seen = {
      [`${KODI}/toleranceXY`]: 20, [`${KODI}/toleranceR`]: 3, [`${KODI}/targetR`]: 350, [`${KODI}/targetT`]: 1.5,
    };
    expect(setConstantsJava(rows({ toleranceR: 2 }), live({ toleranceXY: 0, targetR: 400 }), seen)).toBe(
      text(
        "// Remembered, not what the robot has now: toleranceXY, targetT. Press Init, and if this line stays, check them by hand.",
        "KodiConfig.applyTolerance(20, 2, 400, 1.5);",
      ),
    );
    // A row that says 0 means 0.
    expect(setConstantsJava(rows({ toleranceR: 0 }), live({}), seen)).toBe(text(
      "// Remembered, not what the robot has now: toleranceXY, targetR, targetT. Press Init, and if this line stays, check them by hand.",
      "KodiConfig.applyTolerance(20, 0, 350, 1.5);",
      "KodiConfig.toleranceR = 0;",
    ));
    expect(setConstantsJava([], live({}), seen)).toBe("");
    // 0 was seen, so it is known.
    const zero = { ...seen, [`${KODI}/toleranceXY`]: 0 };
    expect(setConstantsJava(rows({ toleranceR: 2, targetR: 350, targetT: 1.5 }), live({}), zero)).toBe(
      "KodiConfig.applyTolerance(0, 2, 350, 1.5);",
    );
  });

  it("names the numbers that are only remembered, but never the user's own", () => {
    const own = (r: SavedEdit): SavedEdit => ({ ...r, byRobot: true });
    const list = [
      ...rows({ hV: 0.9 }), ...rows({ timeoutSec: 5, kalmanQ: 2 }).map(own), own(row(INTAKE, "power", 0.8)), own(row(INTAKE, "speed", 3)),
    ];
    const values = new Map([...live({ hA: 1, timeoutSec: 5, kalmanQ: 0 }), [`${INTAKE}/power`, 0.5], [`${INTAKE}/speed`, 3]]);
    const seen = { [`${KODI}/hBr`]: 300 };
    const top = (connected: boolean) => setConstantsJava(list, values, seen, connected).split("\n")[0];
    expect(top(true)).toBe(
      "// Remembered, not what the robot has now: hBr, kalmanQ, RobotConfig.IntakeConstants.power. Press Init, and if this line stays, check them by hand.",
    );
    expect(top(false)).toBe(
      "// Not connected. These are the last values seen from the robot: hA, hBr, timeoutSec, kalmanQ, RobotConfig.IntakeConstants.power, RobotConfig.IntakeConstants.speed.",
    );
    for (const connected of [true, false]) {
      expect(setConstantsJava([row(INTAKE, "power", 0.8)], values, seen, connected)).toBe(
        "RobotConfig.IntakeConstants.power = 0.8;",
      );
    }
  });

  it("passes 0, which keeps what is there, for what is not known or not a number, and says so", () => {
    expect(setConstantsJava(rows({ rBr: 25 }), new Map())).toBe(text(
      "// 0 keeps the value the robot has: the app has not seen hV, hA, hBr, vV, vA, vBr, rV, rA.",
      "KodiConfig.applyPursuitConstants(",
      "        0, 0, 0,",
      "        0, 0, 0,",
      "        0, 0, 25);",
    ));
    expect(setConstantsJava(rows({ targetR: 400 }), live({ targetT: "NaN", toleranceR: null }))).toBe(text(
      "// 0 keeps the value the robot has: the app has not seen toleranceXY, toleranceR, targetT.",
      "KodiConfig.applyTolerance(0, 0, 400, 0);",
    ));
  });

  it("sets a 0 and a value that is not finite on a line of its own", () => {
    const values = live({ hV: 0.7, hA: 1, hBr: 300 });
    expect(setConstantsJava(rows({ hV: 0, vV: "NaN", rBr: 25, toleranceXY: "Infinity", targetR: 0 }), values)).toBe(text(
      "// 0 keeps the value the robot has: the app has not seen vA, vBr, rV, rA.",
      "KodiConfig.applyPursuitConstants(",
      "        0, 1, 300,",
      "        0, 0, 0,",
      "        0, 0, 25);",
      "KodiConfig.hV = 0;",
      "KodiConfig.vV = Double.NaN;",
      "// 0 keeps the value the robot has: the app has not seen toleranceR, targetT.",
      "KodiConfig.applyTolerance(0, 0, 0, 0);",
      "KodiConfig.toleranceXY = Double.POSITIVE_INFINITY;",
      "KodiConfig.targetR = 0;",
    ));
  });

  it("passes a number past the int range as a double", () => {
    expect(setConstantsJava(rows({ toleranceXY: 3000000000 }), new Map())).toContain(
      "KodiConfig.applyTolerance(3000000000.0, 0, 0, 0);",
    );
  });

  it("writes only plain lines when no argument of a call changed", () => {
    expect(setConstantsJava(rows({ timeoutSec: 0, somethingNew: 4 }), live({ hV: 0.7 }))).toBe(
      "KodiConfig.timeoutSec = 0;\nKodiConfig.somethingNew = 4;",
    );
  });

  it("keeps the classes apart with a blank line, and writes the others as plain lines", () => {
    const list = [
      row(INTAKE, "power", 0.8),
      row(KODI, "toleranceR", 2),
      // A field the robot no longer lists comes after the rest, but belongs to its class.
      row(INTAKE, "side", "LEFT", "enum"),
      row("a.NotKodiConfig", "hV", 1),
    ];
    expect(setConstantsJava(list, new Map())).toBe(text(
      "RobotConfig.IntakeConstants.power = 0.8;",
      "// RobotConfig.IntakeConstants.side: set to LEFT (write it as EnumClass.LEFT)",
      "",
      "// 0 keeps the value the robot has: the app has not seen toleranceXY, targetR, targetT.",
      "KodiConfig.applyTolerance(0, 2, 0, 0);",
      "",
      "NotKodiConfig.hV = 1;",
    ));
  });

  it("knows a KodiConfig without a package, and writes nothing for no rows", () => {
    expect(setConstantsJava([row("KodiConfig", "targetT", 1.6)], new Map([["KodiConfig/targetR", 350]]))).toContain(
      "KodiConfig.applyTolerance(0, 0, 350, 1.6);",
    );
    expect(setConstantsJava([], new Map())).toBe("");
  });
});
