import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GAMEPAD_BUTTONS } from "../src/protocol/messages";
import { parseClientMessage, parseServerMessage } from "../src/protocol/validate";
import { coerceValue, editToSend, parseInput, type FieldRules } from "../src/protocol/values";

const FIXTURES = join(import.meta.dirname, "../../protocol/fixtures");
const read = (name: string) => readFileSync(join(FIXTURES, name), "utf8");
const samples = (side: "client" | "server") =>
  readdirSync(join(FIXTURES, side)).map((file) => [file, read(`${side}/${file}`)]);

interface Frame {
  name: string;
  frame: string;
}
interface Case {
  field: FieldRules;
  input: unknown;
  ok: boolean;
  value?: unknown;
  code?: string;
}

describe("fixtures", () => {
  it.each(samples("client"))("reads client message %s whole", (_file, text) => {
    const parsed = parseClientMessage(text);
    expect(parsed).toEqual({ ok: true, message: JSON.parse(text) });
  });

  it.each(samples("server"))("reads server message %s whole", (_file, text) => {
    const parsed = parseServerMessage(text);
    expect(parsed).toEqual({ ok: true, message: JSON.parse(text) });
  });

  it.each(JSON.parse(read("invalid-client.json")) as Frame[])(
    "rejects from the app: $name",
    ({ frame }) => expect(parseClientMessage(frame).ok).toBe(false),
  );

  it.each(JSON.parse(read("invalid-server.json")) as Frame[])(
    "rejects from the robot: $name",
    ({ frame }) => expect(parseServerMessage(frame).ok).toBe(false),
  );

  const opModes = (...entries: unknown[]) =>
    parseServerMessage(JSON.stringify({ type: "opModes", opModes: entries, active: { name: null, status: "STOPPED" } }));

  it("leaves out an OpMode of a kind it does not know and keeps the rest", () => {
    const drive = { name: "Drive", group: "", flavor: "TELEOP" };
    expect(opModes({ name: "a", group: "", flavor: "SYSTEM" }, drive)).toMatchObject({
      ok: true,
      message: { opModes: [drive] },
    });
    expect(opModes(drive, { group: "", flavor: "SYSTEM" })).toMatchObject({
      ok: false,
      type: "opModes",
      error: "opModes[1].name must be a string",
    });
  });

  it("takes the list of a robot with SDK 12, which has two OpModes of its own", () => {
    const list = [
      { name: "AutoIntake", group: "$$$$$$$", flavor: "TELEOP" },
      { name: "Test Gamepad", group: "$$$$$$$", flavor: "UTILITY" },
      { name: "Test Hardware", group: "$$$$$$$", flavor: "UTILITY" },
      { name: "Kodi TeleOp", group: "Kodi", flavor: "TELEOP" },
      { name: "Kodi Tuner", group: "Kodi", flavor: "TELEOP" },
    ];
    expect(opModes(...list)).toMatchObject({ ok: true, message: { opModes: list } });
  });

  it("clamps sticks and triggers", () => {
    const text =
      '{"type":"gamepad","id":2,"t":-3.5,"lx":-7,"ly":1.01,"rx":1e300,"ry":-1,"lt":-0.5,"rt":2,"buttons":32767}';
    expect(parseClientMessage(text)).toEqual({
      ok: true,
      message: { type: "gamepad", id: 2, t: -3.5, lx: -1, ly: 1, rx: 1, ry: -1, lt: 0, rt: 1, buttons: 32767 },
    });
  });

  it("numbers the buttons in the protocol's order", () => {
    expect(GAMEPAD_BUTTONS).toEqual([
      "a", "b", "x", "y", "left_bumper", "right_bumper", "back", "start",
      "left_stick_button", "right_stick_button",
      "dpad_up", "dpad_down", "dpad_left", "dpad_right", "guide",
    ]);
  });

  it("ignores fields it does not know", () => {
    expect(parseServerMessage('{"type":"pong","t":1,"extra":true}')).toEqual({
      ok: true,
      message: { type: "pong", t: 1 },
    });
  });
});

describe("value rules", () => {
  it.each(JSON.parse(read("values.json")) as Case[])(
    "$field.type $input",
    ({ field, input, ok, value, code }) => {
      const result = coerceValue(field, input);
      if (ok) expect(result).toEqual({ ok: true, value });
      else expect(result).toMatchObject({ ok: false, code });
    },
  );

  it("sends an emptied text box even when the robot has null", () => {
    expect(editToSend({ type: "string" }, "", null)).toEqual({ ok: true, value: "" });
    expect(editToSend({ type: "string" }, "arm", "arm")).toBeNull();
    expect(editToSend({ type: "string" }, "", "")).toBeNull();
    expect(editToSend({ type: "int" }, "5", 5)).toBeNull();
    expect(editToSend({ type: "int" }, "6", 5)).toEqual({ ok: true, value: 6 });
    expect(editToSend({ type: "double" }, "1.0", 1)).toBeNull();
    expect(editToSend({ type: "int" }, "", null)).toMatchObject({ ok: false });
  });

  it("parses what the user typed", () => {
    expect(parseInput({ type: "int" }, " 12 ")).toEqual({ ok: true, value: 12 });
    expect(parseInput({ type: "double" }, "-1e-3")).toEqual({ ok: true, value: -0.001 });
    expect(parseInput({ type: "double" }, "NaN")).toEqual({ ok: true, value: "NaN" });
    expect(parseInput({ type: "double" }, "")).toMatchObject({ ok: false });
    expect(parseInput({ type: "int" }, "NaN")).toMatchObject({ ok: false });
    expect(parseInput({ type: "string" }, " kept ")).toEqual({ ok: true, value: " kept " });
    expect(parseInput({ type: "boolean" }, "true")).toEqual({ ok: true, value: true });
  });
});
