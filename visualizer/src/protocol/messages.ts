/*
 * MOD LOG
 * - 2026-12-28 | dc6a35d | pre-release | GAMEPAD_BUTTONS, GamepadMessage, ServerMessage: add gamepad, gamepadRelease, gamepadStatus, and hello features.
 * - 2026-12-28 | e821358 | pre-release | GamepadMessage: add sender clock field t and document 200 ms late-frame rule.
 * - 2027-01-01 | pre-release | pre-release | OpModeFlavor: add UTILITY, for the OpModes SDK 12 brings along.
 */
/**
 * Protocol version 1 between the app and the robot (or the mock server).
 * Each message is one JSON text frame holding one object with a `type`.
 * The Java side mirrors these in `core/`, and both parse `protocol/fixtures/`.
 */

export const PROTOCOL_VERSION = 1;
export const DEFAULT_PORT = 8030;

export type FieldType = 'boolean' | 'int' | 'long' | 'float' | 'double' | 'string' | 'enum';

/** `long` is a decimal string. Non-finite `float` and `double` are "NaN", "Infinity" or "-Infinity". */
export type WireValue = boolean | number | string | null;

export interface ConfigField {
  id: string;          // opaque to the app
  path: string[];      // display only: ["PID", "kP"] or ["positions", "2"]
  type: FieldType;
  value: WireValue;
  options?: string[];  // enum only
  min?: number;        // int only (byte and short ranges)
  max?: number;
}

export interface ConfigGroup { id: string; name: string; fields: ConfigField[] }

export interface Pose { x: number; y: number; heading: number }  // field millimeters, millimeters, radians; all finite

export interface TelemetryEntry { key: string; value: string }

export interface RobotPath { id: string; points: [number, number][] }  // field millimeters

export type ErrorCode =
  | 'unknown_field' | 'bad_type' | 'out_of_range' | 'bad_option'
  | 'apply_failed' | 'stale_schema' | 'bad_message' | 'protocol_mismatch'
  | 'unknown_opmode' | 'bad_state' | 'unsupported';

export type OpModeStatus = 'INIT' | 'RUNNING' | 'STOPPED';
/** SDK 12 has OpModes of its own that are `UTILITY`. The app leaves out a flavor it does not know. */
export type OpModeFlavor = 'TELEOP' | 'AUTONOMOUS' | 'UTILITY';
export interface OpModeEntry { name: string; group: string; flavor: OpModeFlavor }
/** The OpMode that is initialised or running; `name` is null when none is. */
export interface ActiveOpMode { name: string | null; status: OpModeStatus }

/** Bit n of `buttons` is the nth of these, by their FTC names. */
export const GAMEPAD_BUTTONS = [
  'a', 'b', 'x', 'y', 'left_bumper', 'right_bumper', 'back', 'start',
  'left_stick_button', 'right_stick_button',
  'dpad_up', 'dpad_down', 'dpad_left', 'dpad_right', 'guide',
] as const;

/** gamepad1 or gamepad2 of the OpMode. */
export type GamepadId = 1 | 2;

/** Sticks from -1 to 1 with up negative, as in the browser and the FTC SDK; triggers from 0 to 1. */
export interface GamepadValues {
  lx: number; ly: number; rx: number; ry: number;
  lt: number; rt: number;
  buttons: number;
}

/**
 * `driverStation`: a gamepad at the Driver Station has that place and wins.
 * `noOpMode`: held for this app, but nothing receives it.
 */
export type GamepadSlotState = 'yours' | 'taken' | 'driverStation' | 'noOpMode' | 'released';

/**
 * Send `gamepad` often: after 300 ms without one that arrived in time the robot zeroes
 * the gamepad, says `released` and ignores the app there until its `gamepadRelease`.
 * `t` is the sender's own clock in milliseconds; a frame that took over 200 ms longer
 * than the quickest one is too late, and the robot takes only zeros from it.
 * After the claim and after each change of the OpMode or its status the robot applies
 * zeros until one frame was all zeros.
 */
export type GamepadMessage = { type: 'gamepad'; id: GamepadId; t: number } & GamepadValues;

export interface ProtocolError { code: ErrorCode; message: string }

export type ClientMessage =
  | { type: 'hello'; protocol: number }
  | { type: 'ping'; t: number }
  | { type: 'patchConfig'; requestId: number; revision: number; id: string; value: Exclude<WireValue, null> }
  | { type: 'opMode'; requestId: number; action: 'init'; name: string }
  | { type: 'opMode'; requestId: number; action: 'start' | 'stop' }
  | GamepadMessage   // the first one claims the gamepad if it is free
  | { type: 'gamepadRelease'; id: GamepadId };

export type ServerMessage =
  | { type: 'hello'; protocol: number; server: string; version: string; features?: string[] }   // "gamepad": takes `gamepad` messages
  | { type: 'pong'; t: number }
  | { type: 'configSchema'; revision: number; groups: ConfigGroup[] }
  | { type: 'configValues'; revision: number; values: { id: string; value: WireValue }[] }
  | { type: 'patchResult'; requestId: number; id: string; ok: true; value: WireValue }
  | { type: 'patchResult'; requestId: number; id: string; ok: false; error: ProtocolError }
  | { type: 'telemetry'; seq: number; timeMs: number; pose?: Pose; entries: TelemetryEntry[] }
  | { type: 'path'; paths: RobotPath[] }   // replaces the whole set
  | { type: 'opModes'; opModes: OpModeEntry[]; active: ActiveOpMode }   // the whole list and state, again after each change
  | { type: 'opModeResult'; requestId: number; ok: true }
  | { type: 'opModeResult'; requestId: number; ok: false; error: ProtocolError }
  | { type: 'gamepadStatus'; id: GamepadId; state: GamepadSlotState }   // only to an app that sent `gamepad`, when it changes
  | { type: 'error'; code: ErrorCode; message: string };
