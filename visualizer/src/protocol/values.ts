/**
 * The rules for a value sent in `patchConfig`. The app uses them to parse what
 * the user typed, and the mock robot uses them to answer. The Java server has
 * the same rules, and `protocol/fixtures/values.json` holds both to them.
 */
import type { ErrorCode, FieldType, WireValue } from "./messages";

export interface FieldRules {
  type: FieldType;
  options?: string[];
  min?: number;
  max?: number;
}

export type Coerced =
  | { ok: true; value: Exclude<WireValue, null> }
  | { ok: false; code: ErrorCode; message: string };

const INT_MIN = -2147483648;
const INT_MAX = 2147483647;
const LONG_MIN = -(2n ** 63n);
const LONG_MAX = 2n ** 63n - 1n;
/** Java's `Float.MAX_VALUE`. */
const FLOAT_MAX = 3.4028234663852886e38;
const NON_FINITE = ["NaN", "Infinity", "-Infinity"];

const fail = (code: ErrorCode, message: string): Coerced => ({
  ok: false,
  code,
  message,
});

/** The shortest decimal that reads back as the same 32-bit float, as Java prints it. */
export function shortestFloat(value: number): number {
  const rounded = Math.fround(value);
  if (!Number.isFinite(rounded)) return rounded;
  for (let digits = 1; digits < 9; digits++) {
    const candidate = Number(rounded.toPrecision(digits));
    if (Math.fround(candidate) === rounded) return candidate;
  }
  return Number(rounded.toPrecision(9));
}

/** Check a patch value against a field, and return the value the robot would store. */
export function coerceValue(field: FieldRules, value: unknown): Coerced {
  switch (field.type) {
    case "boolean":
      return typeof value === "boolean"
        ? { ok: true, value }
        : fail("bad_type", "Expected true or false.");

    case "int": {
      if (typeof value !== "number" || !Number.isInteger(value)) {
        return fail("bad_type", "Expected a whole number.");
      }
      const min = field.min ?? INT_MIN;
      const max = field.max ?? INT_MAX;
      return value < min || value > max
        ? fail("out_of_range", `Must be from ${min} to ${max}.`)
        : { ok: true, value };
    }

    case "long": {
      if (typeof value !== "string" || !/^-?\d+$/.test(value)) {
        return fail("bad_type", "Expected a whole number.");
      }
      const exact = BigInt(value);
      return exact < LONG_MIN || exact > LONG_MAX
        ? fail("out_of_range", "Too large for a long.")
        : { ok: true, value: exact.toString() };
    }

    case "float":
    case "double": {
      if (typeof value === "string") {
        return NON_FINITE.includes(value)
          ? { ok: true, value }
          : fail("bad_type", "Expected a number.");
      }
      if (typeof value !== "number") {
        return fail("bad_type", "Expected a number.");
      }
      const limit = field.type === "float" ? FLOAT_MAX : Number.MAX_VALUE;
      if (!(Math.abs(value) <= limit)) {
        return fail("out_of_range", `Too large for a ${field.type}.`);
      }
      return {
        ok: true,
        value: field.type === "float" ? shortestFloat(value) : value,
      };
    }

    case "string":
      return typeof value === "string"
        ? { ok: true, value }
        : fail("bad_type", "Expected text.");

    case "enum":
      if (typeof value !== "string") {
        return fail("bad_type", "Expected one of the options.");
      }
      return field.options?.includes(value)
        ? { ok: true, value }
        : fail("bad_option", `"${value}" is not one of the options.`);
  }
}

/**
 * What an edited text box should send, or null when it changes nothing. A null
 * value and an emptied box look alike but are not the same.
 */
export function editToSend(
  field: FieldRules,
  typed: string,
  current: WireValue,
): Coerced | null {
  if (current !== null && typed === String(current)) return null;
  const parsed = parseInput(field, typed);
  return parsed.ok && parsed.value === current ? null : parsed;
}

/** Turn what the user typed into the wire form for a field, or explain why not. */
export function parseInput(field: FieldRules, text: string): Coerced {
  if (field.type === "string") return coerceValue(field, text);
  if (field.type === "enum") return coerceValue(field, text);

  const trimmed = text.trim();
  if (field.type === "boolean") {
    if (trimmed === "true" || trimmed === "false") {
      return coerceValue(field, trimmed === "true");
    }
    return fail("bad_type", "Expected true or false.");
  }
  if (field.type === "long") return coerceValue(field, trimmed);

  if (NON_FINITE.includes(trimmed) && field.type !== "int") {
    return coerceValue(field, trimmed);
  }
  const number = trimmed === "" ? NaN : Number(trimmed);
  if (Number.isNaN(number)) return fail("bad_type", "Expected a number.");
  return coerceValue(field, number);
}
