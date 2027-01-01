/*
 * MOD LOG
 * - 2026-12-28 | dc6a35d | pre-release | gamepad, parseClientMessage, parseServerMessage: validate gamepad frames, status, and hello features.
 * - 2026-12-28 | e821358 | pre-release | gamepad: validate finite sender timestamp t on gamepad messages.
 * - 2027-01-01 | pre-release | pre-release | OPMODE_FLAVORS, opModeEntry, Parsed, frame: take UTILITY, leave out OpModes of an unknown flavor, and name the type of a message that fails.
 */
/**
 * Checks on incoming frames. A message that fails is dropped by the app and
 * answered with `error bad_message` by the robot. Unknown fields are ignored.
 */
import {
  GAMEPAD_BUTTONS,
  type ClientMessage,
  type ConfigField,
  type ConfigGroup,
  type ActiveOpMode,
  type ErrorCode,
  type FieldType,
  type GamepadId,
  type GamepadMessage,
  type GamepadSlotState,
  type OpModeEntry,
  type OpModeFlavor,
  type OpModeStatus,
  type Pose,
  type RobotPath,
  type ServerMessage,
  type TelemetryEntry,
  type WireValue,
} from "./messages";

export type Parsed<T> =
  | { ok: true; message: T }
  | { ok: false; error: string; type?: string }; // `type` as the message gave it, if it did

const FIELD_TYPES: readonly FieldType[] = [
  "boolean",
  "int",
  "long",
  "float",
  "double",
  "string",
  "enum",
];

const ERROR_CODES: readonly ErrorCode[] = [
  "unknown_field",
  "bad_type",
  "out_of_range",
  "bad_option",
  "apply_failed",
  "stale_schema",
  "bad_message",
  "protocol_mismatch",
  "unknown_opmode",
  "bad_state",
  "unsupported",
];

const OPMODE_STATUSES: readonly OpModeStatus[] = ["INIT", "RUNNING", "STOPPED"];
const OPMODE_FLAVORS: readonly OpModeFlavor[] = ["TELEOP", "AUTONOMOUS", "UTILITY"];

const GAMEPAD_STATES: readonly GamepadSlotState[] = [
  "yours",
  "taken",
  "driverStation",
  "noOpMode",
  "released",
];
const ALL_BUTTONS = 2 ** GAMEPAD_BUTTONS.length - 1;

/** The longest OpMode name accepted; the robot checks the same number. */
const MAX_OPMODE_NAME = 1000;

class Invalid extends Error {}

type Fields = Record<string, unknown>;

function object(value: unknown, what: string): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Invalid(`${what} must be an object`);
  }
  return value as Fields;
}

function string(value: unknown, what: string): string {
  if (typeof value !== "string") throw new Invalid(`${what} must be a string`);
  return value;
}

function finite(value: unknown, what: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Invalid(`${what} must be a number`);
  }
  return value;
}

function integer(value: unknown, what: string): number {
  const number = finite(value, what);
  if (!Number.isSafeInteger(number)) {
    throw new Invalid(`${what} must be a whole number`);
  }
  return number;
}

function gamepadId(value: unknown): GamepadId {
  if (value !== 1 && value !== 2) throw new Invalid("id must be 1 or 2");
  return value;
}

function gamepad(raw: Fields): GamepadMessage {
  const id = gamepadId(raw.id);
  const buttons = integer(raw.buttons, "buttons");
  if (buttons < 0 || buttons > ALL_BUTTONS) throw new Invalid("buttons is out of range");
  const clamped = (name: string, min: number) =>
    Math.max(min, Math.min(1, finite(raw[name], name)));
  return {
    type: "gamepad",
    id,
    t: finite(raw.t, "t"),
    lx: clamped("lx", -1),
    ly: clamped("ly", -1),
    rx: clamped("rx", -1),
    ry: clamped("ry", -1),
    lt: clamped("lt", 0),
    rt: clamped("rt", 0),
    buttons,
  };
}

function list<T>(
  value: unknown,
  what: string,
  item: (entry: unknown, what: string) => T,
): T[] {
  if (!Array.isArray(value)) throw new Invalid(`${what} must be an array`);
  return value.map((entry, index) => item(entry, `${what}[${index}]`));
}

function wireValue(value: unknown, what: string): WireValue {
  if (value === null) return value;
  if (typeof value === "string" || typeof value === "boolean") return value;
  return finite(value, what);
}

function patchValue(value: unknown): Exclude<WireValue, null> {
  if (typeof value === "string" || typeof value === "boolean") return value;
  // An overflowing literal parses to Infinity; the value rules reject it.
  if (typeof value === "number") return value;
  throw new Invalid("value must be a boolean, number or string");
}

function errorCode(value: unknown): ErrorCode {
  if (!ERROR_CODES.includes(value as ErrorCode)) {
    throw new Invalid("code is not a known error code");
  }
  return value as ErrorCode;
}

/** Null for a flavor a newer SDK may have added: one such OpMode should not cost the whole list. */
function opModeEntry(value: unknown, what: string): OpModeEntry | null {
  const raw = object(value, what);
  const name = string(raw.name, `${what}.name`);
  const group = string(raw.group, `${what}.group`);
  const flavor = string(raw.flavor, `${what}.flavor`) as OpModeFlavor;
  return OPMODE_FLAVORS.includes(flavor) ? { name, group, flavor } : null;
}

function activeOpMode(value: unknown): ActiveOpMode {
  const raw = object(value, "active");
  if (!OPMODE_STATUSES.includes(raw.status as OpModeStatus)) {
    throw new Invalid("active.status is not a known status");
  }
  return {
    name: raw.name === null ? null : string(raw.name, "active.name"),
    status: raw.status as OpModeStatus,
  };
}

function field(value: unknown, what: string): ConfigField {
  const raw = object(value, what);
  if (!FIELD_TYPES.includes(raw.type as FieldType)) {
    throw new Invalid(`${what}.type is not a known field type`);
  }
  const out: ConfigField = {
    id: string(raw.id, `${what}.id`),
    path: list(raw.path, `${what}.path`, string),
    type: raw.type as FieldType,
    value: wireValue(raw.value, `${what}.value`),
  };
  if (raw.options !== undefined) {
    out.options = list(raw.options, `${what}.options`, string);
  }
  if (raw.min !== undefined) out.min = finite(raw.min, `${what}.min`);
  if (raw.max !== undefined) out.max = finite(raw.max, `${what}.max`);
  return out;
}

function group(value: unknown, what: string): ConfigGroup {
  const raw = object(value, what);
  return {
    id: string(raw.id, `${what}.id`),
    name: string(raw.name, `${what}.name`),
    fields: list(raw.fields, `${what}.fields`, field),
  };
}

function pose(value: unknown): Pose {
  const raw = object(value, "pose");
  return {
    x: finite(raw.x, "pose.x"),
    y: finite(raw.y, "pose.y"),
    heading: finite(raw.heading, "pose.heading"),
  };
}

function entry(value: unknown, what: string): TelemetryEntry {
  const raw = object(value, what);
  return {
    key: string(raw.key, `${what}.key`),
    value: string(raw.value, `${what}.value`),
  };
}

function point(value: unknown, what: string): [number, number] {
  if (!Array.isArray(value) || value.length !== 2) {
    throw new Invalid(`${what} must be an [x, y] pair`);
  }
  return [finite(value[0], what), finite(value[1], what)];
}

function robotPath(value: unknown, what: string): RobotPath {
  const raw = object(value, what);
  return {
    id: string(raw.id, `${what}.id`),
    points: list(raw.points, `${what}.points`, point),
  };
}

function frame<T>(text: string, read: (raw: Fields) => T): Parsed<T> {
  let type: string | undefined;
  try {
    const raw = object(JSON.parse(text), "message");
    if (typeof raw.type === "string") type = raw.type;
    return { ok: true, message: read(raw) };
  } catch (error) {
    // The browser's own text quotes the message, so it would differ each time.
    const reason = error instanceof SyntaxError ? "it is not valid JSON" : (error as Error).message;
    return { ok: false, error: reason, ...(type === undefined ? {} : { type }) };
  }
}

/** A frame sent by the app. */
export function parseClientMessage(text: string): Parsed<ClientMessage> {
  return frame<ClientMessage>(text, (raw) => {
    switch (raw.type) {
      case "hello":
        return { type: "hello", protocol: integer(raw.protocol, "protocol") };
      case "ping":
        return { type: "ping", t: finite(raw.t, "t") };
      case "patchConfig":
        return {
          type: "patchConfig",
          requestId: integer(raw.requestId, "requestId"),
          revision: integer(raw.revision, "revision"),
          id: string(raw.id, "id"),
          value: patchValue(raw.value),
        };
      case "opMode": {
        const requestId = integer(raw.requestId, "requestId");
        if (raw.action === "start" || raw.action === "stop") {
          return { type: "opMode", requestId, action: raw.action };
        }
        if (raw.action !== "init") throw new Invalid("action must be init, start or stop");
        const name = string(raw.name, "name");
        if (name === "" || name.length > MAX_OPMODE_NAME) throw new Invalid("name must be the OpMode's name");
        return { type: "opMode", requestId, action: "init", name };
      }
      case "gamepad":
        return gamepad(raw);
      case "gamepadRelease":
        return { type: "gamepadRelease", id: gamepadId(raw.id) };
      default:
        throw new Invalid("unknown message type");
    }
  });
}

/** A frame sent by the robot. */
export function parseServerMessage(text: string): Parsed<ServerMessage> {
  return frame<ServerMessage>(text, (raw) => {
    switch (raw.type) {
      case "hello": {
        const message: ServerMessage = {
          type: "hello",
          protocol: integer(raw.protocol, "protocol"),
          server: string(raw.server, "server"),
          version: string(raw.version, "version"),
        };
        if (raw.features !== undefined) message.features = list(raw.features, "features", string);
        return message;
      }
      case "pong":
        return { type: "pong", t: finite(raw.t, "t") };
      case "configSchema":
        return {
          type: "configSchema",
          revision: integer(raw.revision, "revision"),
          groups: list(raw.groups, "groups", group),
        };
      case "configValues":
        return {
          type: "configValues",
          revision: integer(raw.revision, "revision"),
          values: list(raw.values, "values", (value, what) => {
            const item = object(value, what);
            return {
              id: string(item.id, `${what}.id`),
              value: wireValue(item.value, `${what}.value`),
            };
          }),
        };
      case "patchResult": {
        const head = {
          type: "patchResult" as const,
          requestId: integer(raw.requestId, "requestId"),
          id: string(raw.id, "id"),
        };
        if (raw.ok === true) {
          return { ...head, ok: true, value: wireValue(raw.value, "value") };
        }
        if (raw.ok !== false) throw new Invalid("ok must be true or false");
        const error = object(raw.error, "error");
        return {
          ...head,
          ok: false,
          error: {
            code: errorCode(error.code),
            message: string(error.message, "error.message"),
          },
        };
      }
      case "telemetry": {
        const message: ServerMessage = {
          type: "telemetry",
          seq: integer(raw.seq, "seq"),
          timeMs: finite(raw.timeMs, "timeMs"),
          entries: list(raw.entries, "entries", entry),
        };
        if (raw.pose !== undefined) message.pose = pose(raw.pose);
        return message;
      }
      case "path":
        return { type: "path", paths: list(raw.paths, "paths", robotPath) };
      case "opModes":
        return {
          type: "opModes",
          opModes: list(raw.opModes, "opModes", opModeEntry).filter((entry) => entry !== null),
          active: activeOpMode(raw.active),
        };
      case "opModeResult": {
        const requestId = integer(raw.requestId, "requestId");
        if (raw.ok === true) return { type: "opModeResult", requestId, ok: true };
        if (raw.ok !== false) throw new Invalid("ok must be true or false");
        const error = object(raw.error, "error");
        return {
          type: "opModeResult",
          requestId,
          ok: false,
          error: { code: errorCode(error.code), message: string(error.message, "error.message") },
        };
      }
      case "gamepadStatus":
        if (!GAMEPAD_STATES.includes(raw.state as GamepadSlotState)) {
          throw new Invalid("state is not a known gamepad state");
        }
        return {
          type: "gamepadStatus",
          id: gamepadId(raw.id),
          state: raw.state as GamepadSlotState,
        };
      case "error":
        return {
          type: "error",
          code: errorCode(raw.code),
          message: string(raw.message, "message"),
        };
      default:
        throw new Invalid("unknown message type");
    }
  });
}
