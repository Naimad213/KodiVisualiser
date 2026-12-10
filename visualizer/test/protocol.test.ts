import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseClientMessage, parseServerMessage } from "../src/protocol/validate";
import { coerceValue, parseInput, type FieldRules } from "../src/protocol/values";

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
