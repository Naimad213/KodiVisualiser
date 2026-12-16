import { describe, expect, it } from "vitest";
import { changedFields, javaClass, javaLines, javaStatement, javaTarget, type Change } from "../src/live/changes";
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

describe("changed values", () => {
  it("lists what differs from the first values seen, and skips what is missing", () => {
    const initial = new Map<string, WireValue>([
      ["a.b.Drive/kP", 1],
      ["a.b.Drive/gear", 2],
    ]);
    const values = new Map<string, WireValue>([
      ["a.b.Drive/kP", 1.5],
      ["a.b.Drive/gear", 2],
      ["a.b.Drive/positions/2", 9],
    ]);
    const changes = changedFields([drive], initial, values);
    expect(changes.map((c) => [c.field.id, c.initial, c.value])).toEqual([["a.b.Drive/kP", 1, 1.5]]);
    expect(changedFields([drive], initial, new Map())).toEqual([]);
  });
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
    expect(line("string", null)).toBe("Drive.v = null;");
    expect(line("enum", "LEFT")).toBe("// Drive.v: set to LEFT (write it as EnumClass.LEFT)");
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
