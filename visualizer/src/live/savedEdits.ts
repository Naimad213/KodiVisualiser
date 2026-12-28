/*
 * MOD LOG
 * - 2026-12-28 | c160190 | pre-release | savedEdits: store confirmed config edits per robot in localStorage and plan reapply.
 * - 2026-12-28 | 6caa45f | pre-release | Resend, shown, planReapply: include Java target name, live value, and saved value for review.
 */
/**
 * The edits the user made and the robot confirmed, kept in this browser. The
 * robot forgets them when it restarts, so they are held here until they are
 * copied into the Java code or sent again. Values the robot's own code changed
 * are never in this list: sending an old counter back would break the robot.
 */
import type { ConfigField, ConfigGroup, FieldType, WireValue } from "../protocol/messages";
import { coerceValue } from "../protocol/values";
import { javaTarget, type Change } from "./changes";

export interface SavedEdit {
  id: string;
  groupId: string;
  groupName: string;
  path: string[];
  type: FieldType;
  options?: string[]; // enum only
  /** What the field held before the first edit. */
  first: WireValue;
  /** What the robot confirmed last. */
  value: Exclude<WireValue, null>;
  /** When it was confirmed, in milliseconds since 1970. */
  savedAt: number;
}

interface SavedRobot {
  address: string;
  /** Oldest first. */
  edits: SavedEdit[];
}

const KEY = "kodi_saved_edits";
const VERSION = 1;
export const MAX_EDITS = 200;
export const MAX_ROBOTS = 5;

/**
 * The list after the robot confirmed an edit. The first value of an earlier
 * edit is kept, and a field that is back to its first value leaves the list.
 */
export function withConfirmed(
  edits: readonly SavedEdit[],
  group: ConfigGroup,
  field: ConfigField,
  first: WireValue,
  value: WireValue,
  savedAt: number,
): SavedEdit[] {
  const earlier = edits.find((edit) => edit.id === field.id && edit.type === field.type);
  const start = earlier ? earlier.first : first;
  const rest = edits.filter((edit) => edit.id !== field.id);
  // Null cannot be sent, so there would be nothing to apply again.
  if (value === null || value === start) return rest;
  const edit: SavedEdit = {
    id: field.id,
    groupId: group.id,
    groupName: group.name,
    path: field.path,
    type: field.type,
    ...(field.options ? { options: field.options } : {}),
    first: start,
    value,
    savedAt,
  };
  return [...rest, edit].slice(-MAX_EDITS);
}

/** One value that would be sent, with the texts to show before it is. */
export interface Resend {
  edit: SavedEdit;
  /** As in the Java code, such as `Drive.pid.kP`. */
  name: string;
  /** What the robot has now. */
  now: string;
  /** What it would get. */
  saved: string;
}

/** Text in quotes, so an empty one can be seen and "2" is not taken for 2. */
const shown = (type: FieldType, value: WireValue) =>
  type === "string" && value !== null ? JSON.stringify(value) : String(value);

export interface ReapplyPlan {
  send: Resend[];
  /** The robot has this value now. */
  already: SavedEdit[];
  /** The field is gone, or can no longer hold this value. */
  missing: SavedEdit[];
}

/** Which saved edits can be sent to the robot as it is now. */
export function planReapply(
  saved: readonly SavedEdit[],
  groups: readonly ConfigGroup[],
  values: ReadonlyMap<string, WireValue>,
): ReapplyPlan {
  const fields = new Map(groups.flatMap((group) => group.fields.map((field) => [field.id, field])));
  const plan: ReapplyPlan = { send: [], already: [], missing: [] };
  for (const edit of saved) {
    const field = fields.get(edit.id);
    if (!field || field.type !== edit.type || !coerceValue(field, edit.value).ok) plan.missing.push(edit);
    else if (values.get(edit.id) === edit.value) plan.already.push(edit);
    else {
      plan.send.push({
        edit,
        name: javaTarget({ id: edit.groupId, name: edit.groupName, fields: [] }, field),
        now: shown(field.type, values.get(edit.id) ?? null),
        saved: shown(field.type, edit.value),
      });
    }
  }
  return plan;
}

/** The saved edits in the form `javaLines` takes, sorted by class and field. */
export function savedChanges(saved: readonly SavedEdit[]): Change[] {
  const compare = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });
  return [...saved]
    .sort((a, b) => compare(a.groupId, b.groupId) || compare(a.path.join("."), b.path.join(".")))
    .map(({ id, groupId, groupName, path, type, options, first, value }) => ({
      group: { id: groupId, name: groupName, fields: [] },
      field: { id, path, type, value, options },
      initial: first,
      value,
    }));
}

/** The edits saved for a robot address; none if storage is blocked or its content is not valid. */
export function loadSavedEdits(address: string): SavedEdit[] {
  return readRobots().find((robot) => robot.address === address)?.edits ?? [];
}

/** Replace the edits saved for a robot address. Returns false if the browser did not keep them. */
export function storeSavedEdits(address: string, edits: readonly SavedEdit[]): boolean {
  const robots: SavedRobot[] = readRobots().filter((robot) => robot.address !== address);
  // The robot saved to last goes at the end, so the oldest is dropped first.
  if (edits.length > 0) robots.push({ address, edits: edits.slice(-MAX_EDITS) });
  try {
    localStorage.setItem(KEY, JSON.stringify({ version: VERSION, robots: robots.slice(-MAX_ROBOTS) }));
    return true;
  } catch {
    return false;
  }
}

function readRobots(): SavedRobot[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (!isObject(data) || data.version !== VERSION || !Array.isArray(data.robots)) return [];
    return data.robots.flatMap((robot: unknown) =>
      isObject(robot) && typeof robot.address === "string" && Array.isArray(robot.edits)
        ? [{ address: robot.address, edits: robot.edits.filter(isSavedEdit).slice(-MAX_EDITS) }]
        : [],
    );
  } catch {
    return [];
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
const isStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");
/** The first value is only shown and compared, so an enum option that is gone since is fine. */
const isWireValue = (value: unknown): value is WireValue =>
  value === null || typeof value === "string" || typeof value === "boolean" || typeof value === "number";

const TYPES: readonly unknown[] = [
  "boolean", "int", "long", "float", "double", "string", "enum",
] satisfies FieldType[];

function isSavedEdit(raw: unknown): raw is SavedEdit {
  if (!isObject(raw) || !TYPES.includes(raw.type)) return false;
  if (raw.options !== undefined && !isStrings(raw.options)) return false;
  const rules = { type: raw.type as FieldType, options: raw.options };
  return (
    typeof raw.id === "string" &&
    typeof raw.groupId === "string" &&
    typeof raw.groupName === "string" &&
    isStrings(raw.path) &&
    typeof raw.savedAt === "number" &&
    isWireValue(raw.first) &&
    coerceValue(rules, raw.value).ok
  );
}
