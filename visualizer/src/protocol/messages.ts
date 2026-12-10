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
  | 'apply_failed' | 'stale_schema' | 'bad_message' | 'protocol_mismatch';

export interface ProtocolError { code: ErrorCode; message: string }

export type ClientMessage =
  | { type: 'hello'; protocol: number }
  | { type: 'ping'; t: number }
  | { type: 'patchConfig'; requestId: number; revision: number; id: string; value: Exclude<WireValue, null> };

export type ServerMessage =
  | { type: 'hello'; protocol: number; server: string; version: string }
  | { type: 'pong'; t: number }
  | { type: 'configSchema'; revision: number; groups: ConfigGroup[] }
  | { type: 'configValues'; revision: number; values: { id: string; value: WireValue }[] }
  | { type: 'patchResult'; requestId: number; id: string; ok: true; value: WireValue }
  | { type: 'patchResult'; requestId: number; id: string; ok: false; error: ProtocolError }
  | { type: 'telemetry'; seq: number; timeMs: number; pose?: Pose; entries: TelemetryEntry[] }
  | { type: 'path'; paths: RobotPath[] }   // replaces the whole set
  | { type: 'error'; code: ErrorCode; message: string };
