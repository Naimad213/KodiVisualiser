/*
 * MOD LOG
 * - 2026-12-28 | 95848eb | pre-release | MAX_FILE_BYTES, MAX_WAYPOINTS: export path limits for Java and robot importers.
 */
/**
 * A path for the KodiPursuit follower. The start pose is placed on the field;
 * waypoints are in the robot's start frame, exactly as passed to `goTo`.
 */
import type { Point } from "../pursuit/controller";
import {
  DEFAULT_DRIVE,
  TUNED,
  type DriveModel,
  type PursuitParams,
} from "../pursuit/params";

export const FILE_FORMAT = "kodi-path";
export const FILE_VERSION = 2;
/** Version 1 files measured the start and the robot in inches. */
export const FILE_EXTENSION = ".kodi.json";
const MM_PER_INCH_V1 = 25.4;

/** On the field: millimeters from the bottom left corner, degrees counterclockwise from +x. */
export interface StartPose {
  x: number;
  y: number;
  heading: number;
}

/** From the start pose: millimeters right and forward, degrees counterclockwise. */
export interface Waypoint {
  x: number;
  y: number;
  /** null keeps the heading target, like `goTo(x, y)`. */
  heading: number | null;
}

export interface PathDoc {
  start: StartPose;
  waypoints: Waypoint[];
  pursuit: PursuitParams;
  drive: DriveModel;
}

const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** A point in the start frame, as a field point. */
export function toField(start: StartPose, x: number, y: number): { x: number; y: number } {
  const forward = radians(start.heading);
  const right = forward - Math.PI / 2;
  return {
    x: start.x + x * Math.cos(right) + y * Math.cos(forward),
    y: start.y + x * Math.sin(right) + y * Math.sin(forward),
  };
}

/** A field point, as a point in the start frame. */
export function fromField(start: StartPose, point: { x: number; y: number }): { x: number; y: number } {
  const forward = radians(start.heading);
  const right = forward - Math.PI / 2;
  const dx = point.x - start.x;
  const dy = point.y - start.y;
  return {
    x: dx * Math.cos(right) + dy * Math.sin(right),
    y: dx * Math.cos(forward) + dy * Math.sin(forward),
  };
}

export const toPoints = (waypoints: Waypoint[]): Point[] =>
  waypoints.map(({ x, y, heading }) => ({ x, y, theta: heading ?? NaN }));

export function createDefaultPath(): PathDoc {
  return {
    // Along the open floor below the HIVEs.
    start: { x: 900, y: 300, heading: 90 },
    waypoints: [
      { x: 0, y: 700, heading: null },
      { x: 900, y: 750, heading: null },
      { x: 1700, y: 200, heading: -90 },
    ],
    pursuit: { ...TUNED },
    drive: { ...DEFAULT_DRIVE },
  };
}

export function serializePath(doc: PathDoc): string {
  return `${JSON.stringify({ format: FILE_FORMAT, version: FILE_VERSION, ...doc }, null, 2)}\n`;
}

export type LoadResult =
  | { ok: true; doc: PathDoc; warning: string | null }
  | { ok: false; error: string };

type Fields = Record<string, unknown>;

const isRecord = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/** Known figures from the file over the defaults; anything else is kept as it is. */
function figures<T extends object>(defaults: Readonly<T>, raw: unknown): T {
  const out: Fields = { ...(defaults as Fields), ...(isRecord(raw) ? raw : {}) };
  for (const [name, value] of Object.entries(defaults as Fields)) {
    if (!isNumber(out[name])) out[name] = value;
  }
  return out as T;
}

export const MAX_FILE_BYTES = 512 * 1024;
export const MAX_WAYPOINTS = 500;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function sanitizeJson(_key: string, value: unknown): unknown {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const clean: Fields = {};
    for (const [k, v] of Object.entries(value as Fields)) {
      if (!FORBIDDEN_KEYS.has(k)) clean[k] = v;
    }
    return clean;
  }
  return value;
}

export function parsePath(text: string): LoadResult {
  if (text.length > MAX_FILE_BYTES) {
    return { ok: false, error: "This file is too large to open." };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text, sanitizeJson);
  } catch {
    return { ok: false, error: "This file isn't valid JSON." };
  }
  if (!isRecord(raw) || raw.format !== FILE_FORMAT) {
    return {
      ok: false,
      error: "This isn't a KodiVisualizer path file. Only KodiVisualizer path files can be opened.",
    };
  }
  const { format, version, start, waypoints, pursuit, drive, ...rest } = raw;
  const place = (p: unknown): p is Fields => isRecord(p) && isNumber(p.x) && isNumber(p.y);
  if (!place(start) || !isNumber(start.heading)) {
    return { ok: false, error: "The file has no start pose." };
  }
  const heading = (p: Fields) => p.heading === null || p.heading === undefined || isNumber(p.heading);
  if (!Array.isArray(waypoints) || waypoints.length > MAX_WAYPOINTS || !waypoints.every((p) => place(p) && heading(p))) {
    return { ok: false, error: "The file has a waypoint without a position." };
  }
  const doc = {
    ...rest,
    start: { ...start } as unknown as StartPose,
    waypoints: (waypoints as Fields[]).map(
      (p) => ({ ...p, heading: isNumber(p.heading) ? p.heading : null }) as unknown as Waypoint,
    ),
    pursuit: figures<PursuitParams>(TUNED, pursuit),
    drive: figures<DriveModel>(DEFAULT_DRIVE, drive),
  };
  if (version === 1) {
    // Version 1 stored these in inches.
    const mm = (inches: number) => Math.round(inches * MM_PER_INCH_V1 * 10) / 10;
    doc.start.x = mm(doc.start.x);
    doc.start.y = mm(doc.start.y);
    const raw = isRecord(drive) ? drive : {};
    if (isNumber(raw.length)) doc.drive.length = mm(raw.length);
    if (isNumber(raw.width)) doc.drive.width = mm(raw.width);
  }
  const newer = isNumber(version) && version > FILE_VERSION;
  return {
    ok: true,
    doc,
    warning: newer ? "This file was saved by a newer version; some of it may not show." : null,
  };
}

/** `name` with the path extension, once. */
export const fileName = (name: string) =>
  `${name.replace(/(\.kodi)?\.json$/i, "")}${FILE_EXTENSION}`;
