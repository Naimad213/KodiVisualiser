/*
 * MOD LOG
 * - 2026-12-28 | c160190 | pre-release | savedEdits: store confirmed config edits per robot in localStorage and plan reapply.
 * - 2026-12-28 | 6caa45f | pre-release | Resend, shown, planReapply: include Java target name, live value, and saved value for review.
 * - 2027-01-01 | pre-release | pre-release | byRobot, currentValues, withRobotValues, firstValue, capped, planReapply: keep what the robot changed next to the user's edits, and never send it back.
 * - 2027-01-01 | pre-release | pre-release | withSeen, loadSaved, storeSavedEdits: keep the last numbers seen for the two KodiConfig calls next to the edits; drop savedChanges.
 * - 2027-01-01 | pre-release | pre-release | currentValues, withRobotValues, withSeen, loadedAgain, startAfterInit: only a new list from the robot can mean a restart; a change it reports is a value, also at 0 or at the first one.
 * - 2027-01-01 | pre-release | pre-release | setConstantsRan, startAfterInit, withSeen, withConfirmed, SavedEdit.robots: what KodiConfig holds counts once setConstants() has run, and a reset brings back the robot's own change under the edit.
 * - 2027-01-01 | pre-release | pre-release | Patched, withPatched, prunePatched, setConstantsRan, loadSaved, storeSavedEdits: track pre-Init browser patches on KodiConfig call args so undo-half or Clear + reload before Init is not mistaken for setConstants().
 */
/**
 * The edits the user made and the robot confirmed, kept in this browser. The
 * robot forgets them when it restarts, so they are held here until they are
 * copied into the Java code or sent again. Values the robot's own code changed
 * are kept too, for the Java, but marked `byRobot` and never sent: sending an
 * old counter back would break the robot.
 */
import type { ConfigField, ConfigGroup, FieldType, WireValue } from "../protocol/messages";
import { coerceValue } from "../protocol/values";
import { isCallArgument, isKodiConfig, javaTarget } from "./changes";

export interface SavedEdit {
  id: string;
  groupId: string;
  groupName: string;
  path: string[];
  type: FieldType;
  options?: string[]; // enum only
  /** What the field held before the first edit, or before the robot changed it. */
  first: WireValue;
  /** What the robot confirmed last, or changed it to. */
  value: Exclude<WireValue, null>;
  /** When it was saved, in milliseconds since 1970; 0 for a row that is not saved yet. */
  savedAt: number;
  /** The robot's own code or its tuner changed it, not the user. */
  byRobot?: true;
  /** A user edit made before setConstants() ran, so `first` is not yet what that sets. */
  beforeInit?: true;
  /** The robot's own change this user edit took the place of. It is back when the edit is undone. */
  robots?: Pick<SavedEdit, "first" | "value">;
}

/**
 * The last number setConstants() or anything after it gave each argument of the two KodiConfig
 * calls, by field id. What they hold before it has run does not count.
 */
export type Seen = Readonly<Record<string, number>>;

/**
 * The last non-zero number the browser itself patched into a KodiConfig call argument while
 * setConstants() had not run yet, by field id.
 */
export type Patched = Readonly<Record<string, number>>;

/**
 * The fields that changed since the robot sent its list, by id. What the list came with may be
 * from a restart; what the robot changed or confirmed afterwards is meant, also at 0.
 */
export interface Moved {
  has(id: string): boolean;
}
const NONE: Moved = new Set<string>();

interface SavedRobot {
  address: string;
  /** The robot's own changes, then the user's edits, oldest first. */
  edits: SavedEdit[];
  /** Missing in what was stored before there was one. */
  seen?: Seen;
  /** Confirmed browser patches on KodiConfig call arguments made before setConstants() ran. */
  patched?: Record<string, number>;
}

const KEY = "kodi_saved_edits";
const VERSION = 1;
export const MAX_EDITS = 200;
export const MAX_ROBOTS = 5;

/** At most as many as are stored. The robot's own rows come first, so they are dropped first. */
function capped(edits: readonly SavedEdit[]): SavedEdit[] {
  return [...edits.filter((edit) => edit.byRobot), ...edits.filter((edit) => !edit.byRobot)].slice(-MAX_EDITS);
}

/** What a field held before the user's first edit, if it held `before` just before this one. */
export function firstValue(edits: readonly SavedEdit[], field: ConfigField, before: WireValue): WireValue {
  const earlier = edits.find((edit) => edit.id === field.id && edit.type === field.type && !edit.byRobot);
  return earlier ? earlier.first : before;
}

/**
 * The list after the robot confirmed an edit. The first value of an earlier
 * edit is kept, and a field that is back to its first value leaves the list.
 */
export function withConfirmed(
  edits: readonly SavedEdit[],
  group: ConfigGroup,
  field: ConfigField,
  before: WireValue,
  value: WireValue,
  savedAt: number,
  /** What to keep with a first edit. */
  start: Pick<SavedEdit, "beforeInit" | "robots"> = {},
): SavedEdit[] {
  const first = firstValue(edits, field, before);
  const rest = edits.filter((edit) => edit.id !== field.id);
  const earlier = edits.find((edit) => edit.id === field.id && edit.type === field.type && !edit.byRobot);
  const { beforeInit, robots } = earlier ?? start;
  if (value === first && robots) {
    return capped([...rest, { ...newEdit(group, field, robots.first, robots.value, savedAt), byRobot: true }]);
  }
  // Null cannot be sent, so there would be nothing to apply again.
  if (value === null || value === first) return rest;
  const edit = newEdit(group, field, first, value, savedAt);
  return capped([...rest, { ...edit, ...(beforeInit ? { beforeInit } : {}), ...(robots ? { robots } : {}) }]);
}

function newEdit(
  group: ConfigGroup,
  field: ConfigField,
  first: WireValue,
  value: Exclude<WireValue, null>,
  savedAt: number,
): SavedEdit {
  return {
    id: field.id,
    groupId: group.id,
    groupName: group.name,
    path: field.path,
    type: field.type,
    ...(field.options ? { options: field.options } : {}),
    first,
    value,
    savedAt,
  };
}

/**
 * The rows of the Config tab's card: every user edit with its saved value, and
 * what the robot changed itself with its live value, or with the saved one
 * while the live one is not known or the robot has restarted. What the robot
 * itself changed back to its first value has no row.
 */
export function currentValues(
  saved: readonly SavedEdit[],
  groups: readonly ConfigGroup[],
  initial: ReadonlyMap<string, WireValue>,
  values: ReadonlyMap<string, WireValue>,
  moved: Moved = NONE,
): SavedEdit[] {
  const left = new Map(saved.map((edit) => [edit.id, edit]));
  const rows: SavedEdit[] = [];
  for (const group of groups) {
    for (const field of group.fields) {
      const edit = left.get(field.id);
      left.delete(field.id);
      if (edit && !edit.byRobot) {
        rows.push(edit);
        continue;
      }
      const own = edit?.type === field.type ? edit : undefined;
      const first = own ? own.first : initial.get(field.id);
      const now = values.get(field.id);
      // KodiConfig is all 0 until setConstants() runs, so a 0 there is a restart and not a number to keep.
      const unset = now === 0 && isKodiConfig(group.id) && !moved.has(field.id);
      if (now === undefined || now === first || unset) {
        if (own && !moved.has(field.id)) rows.push(own);
      } else if (now !== null && first !== undefined) {
        rows.push({ ...newEdit(group, field, first, now, own?.savedAt ?? 0), byRobot: true });
      }
    }
  }
  return [...rows, ...sorted([...left.values()])];
}

/**
 * The list to store once the robot changed values itself. The user's edits stay
 * as they are. It is `edits` itself when there is nothing new to store.
 */
export function withRobotValues(
  edits: SavedEdit[],
  groups: readonly ConfigGroup[],
  initial: ReadonlyMap<string, WireValue>,
  values: ReadonlyMap<string, WireValue>,
  savedAt: number,
  moved: Moved = NONE,
): SavedEdit[] {
  const before = new Map(edits.map((edit) => [edit.id, edit]));
  const rows = currentValues(edits, groups, initial, values, moved)
    .filter((row) => row.byRobot)
    .map((row) => {
      const old = before.get(row.id);
      return old && old.type === row.type && old.value === row.value ? old : { ...row, savedAt };
    });
  const next = capped([...rows, ...edits.filter((edit) => !edit.byRobot)]);
  const same = new Set(edits);
  return next.length === edits.length && next.every((edit) => same.has(edit)) ? edits : next;
}

/**
 * `seen` with the robot's values of now, for the classes (by id) whose setConstants() has run.
 * It is `seen` itself when there is nothing new.
 */
export function withSeen(
  seen: Seen,
  groups: readonly ConfigGroup[],
  values: ReadonlyMap<string, WireValue>,
  ran: ReadonlySet<string>,
): Seen {
  const fresh = groups.filter(({ id }) => ran.has(id)).flatMap((group) =>
    callArguments(group).flatMap((id): [string, number][] => {
      const now = values.get(id);
      return isNumber(now) && seen[id] !== now ? [[id, now]] : [];
    }),
  );
  return fresh.length > 0 ? { ...seen, ...Object.fromEntries(fresh) } : seen;
}

/** The ids of the arguments of the two KodiConfig calls; none for any other class. */
export function callArguments(group: ConfigGroup): string[] {
  return group.fields.filter(({ path }) => isCallArgument(group.id, path)).map(({ id }) => id);
}

/**
 * `patched` after the robot confirmed a browser patch. Only non-zero numbers on KodiConfig
 * call arguments before setConstants() has run are kept; patching to 0 clears the entry.
 */
export function withPatched(
  patched: Patched,
  group: ConfigGroup,
  id: string,
  value: WireValue,
  ran: ReadonlySet<string>,
): Patched {
  if (ran.has(group.id) || !callArguments(group).includes(id)) return patched;
  if (isNumber(value) && value !== 0) {
    return patched[id] === value ? patched : { ...patched, [id]: value };
  }
  if (!(id in patched)) return patched;
  const next = { ...patched };
  delete next[id];
  return next;
}

/**
 * `patched` with entries cleared when the robot holds 0 for them (restarted) or once their
 * class's setConstants() has run. Returns `patched` itself when nothing changes.
 */
export function prunePatched(
  patched: Patched,
  groups: readonly ConfigGroup[],
  values: ReadonlyMap<string, WireValue>,
  ran: ReadonlySet<string> = new Set(),
): Patched {
  if (Object.keys(patched).length === 0) return patched;
  const drop = new Set<string>();
  for (const group of groups) {
    const cleared = ran.has(group.id);
    for (const id of callArguments(group)) {
      if (id in patched && (cleared || values.get(id) === 0)) drop.add(id);
    }
  }
  if (drop.size === 0) return patched;
  return Object.fromEntries(Object.entries(patched).filter(([id]) => !drop.has(id)));
}

/**
 * True when two or more arguments of the two KodiConfig calls got a number at once: that was
 * setConstants(), so now a 0 in the others is meant too. `before` is empty for a list after a
 * hello. Numbers the user set (or patched before Init) do not count, and a list after a hello
 * must also hold more numbers than it has lost of those in `seen`.
 */
export function setConstantsRan(
  group: ConfigGroup,
  before: ReadonlyMap<string, WireValue>,
  values: ReadonlyMap<string, WireValue>,
  edits: readonly SavedEdit[],
  seen: Seen = {},
  patched: Patched = {},
): boolean {
  const users = new Map(edits.filter((edit) => !edit.byRobot).map((edit) => [edit.id, edit.value]));
  const set = callArguments(group).filter((id) => {
    const now = values.get(id);
    return !before.get(id) && isNumber(now) && now !== 0 && now !== users.get(id) && now !== patched[id];
  });
  const lost = callArguments(group).filter((id) => before.get(id) === undefined && values.get(id) === 0 && seen[id]);
  return set.length > Math.max(1, lost.length);
}

/**
 * True when every argument of the two KodiConfig calls is 0 and more than one was not before:
 * the class was loaded again without a new connection. Code and patches do not do that at once.
 */
export function loadedAgain(
  groups: readonly ConfigGroup[],
  before: ReadonlyMap<string, WireValue>,
  values: ReadonlyMap<string, WireValue>,
): boolean {
  return groups.some((group) => {
    const ids = callArguments(group);
    return ids.every((id) => values.get(id) === 0) && ids.filter((id) => isNumber(before.get(id)) && before.get(id) !== 0).length > 1;
  });
}

/**
 * An edit made before setConstants() ran, now that it has. If that set another value, the edit
 * goes back to it, and it is a change of the robot's own. If not, 0 was the real start.
 */
export function startAfterInit(edit: SavedEdit, now: WireValue | undefined): SavedEdit {
  if (!edit.beforeInit) return edit;
  const { beforeInit: _, robots, ...rest } = edit;
  const first = isNumber(now) && now !== 0 && now !== edit.value ? now : 0;
  const start = robots?.first ?? edit.first;
  return { ...rest, first, ...(start !== first ? { robots: { first: start, value: first } } : {}) };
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

/** Which of the user's saved edits can be sent to the robot as it is now. */
export function planReapply(
  saved: readonly SavedEdit[],
  groups: readonly ConfigGroup[],
  values: ReadonlyMap<string, WireValue>,
): ReapplyPlan {
  const fields = new Map(groups.flatMap((group) => group.fields.map((field) => [field.id, field])));
  const plan: ReapplyPlan = { send: [], already: [], missing: [] };
  for (const edit of saved) {
    if (edit.byRobot) continue;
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

/** By class and field. */
function sorted(saved: readonly SavedEdit[]): SavedEdit[] {
  const compare = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });
  return [...saved].sort(
    (a, b) => compare(a.groupId, b.groupId) || compare(a.path.join("."), b.path.join(".")),
  );
}

/** The edits saved for a robot address; none if storage is blocked or its content is not valid. */
export function loadSavedEdits(address: string): SavedEdit[] {
  return loadSaved(address).edits;
}

/** The same, with the numbers seen and pre-Init patches from that robot. */
export function loadSaved(address: string): { edits: SavedEdit[]; seen: Seen; patched: Patched } {
  const robot = readRobots().find((robot) => robot.address === address);
  return { edits: robot?.edits ?? [], seen: robot?.seen ?? {}, patched: robot?.patched ?? {} };
}

/**
 * Replace the edits saved for a robot address, and the numbers seen or pre-Init
 * patches if they are given. Returns false if the browser did not keep them.
 */
export function storeSavedEdits(
  address: string,
  edits: readonly SavedEdit[],
  seen?: Seen,
  patched?: Patched,
): boolean {
  const prev = seen === undefined || patched === undefined ? loadSaved(address) : undefined;
  const nextSeen = seen ?? prev!.seen;
  const nextPatched = patched ?? prev!.patched;
  const robots: SavedRobot[] = readRobots().filter((robot) => robot.address !== address);
  // The robot saved to last goes at the end, so the oldest is dropped first.
  const anySeen = Object.keys(nextSeen).length > 0;
  const anyPatched = Object.keys(nextPatched).length > 0;
  if (edits.length > 0 || anySeen || anyPatched) {
    robots.push({
      address,
      edits: capped(edits),
      ...(anySeen ? { seen: nextSeen } : {}),
      ...(anyPatched ? { patched: { ...nextPatched } } : {}),
    });
  }
  while (robots.length > MAX_ROBOTS) {
    // Every robot connected to leaves something here, but what the user typed is worth more.
    const spare = robots.slice(0, -1).findIndex((robot) => robot.edits.every((edit) => edit.byRobot));
    robots.splice(Math.max(spare, 0), 1);
  }
  try {
    localStorage.setItem(KEY, JSON.stringify({ version: VERSION, robots }));
    return true;
  } catch {
    return false;
  }
}

function readRobots(): SavedRobot[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (!isObject(data) || data.version !== VERSION || !Array.isArray(data.robots)) return [];
    return data.robots.flatMap((robot: unknown) => {
      if (!isObject(robot) || typeof robot.address !== "string" || !Array.isArray(robot.edits)) return [];
      const seen = readSeen(robot.seen);
      const patched = readPatched(robot.patched);
      return [{
        address: robot.address,
        edits: capped(robot.edits.filter(isSavedEdit)),
        ...(Object.keys(seen).length > 0 ? { seen } : {}),
        ...(Object.keys(patched).length > 0 ? { patched } : {}),
      }];
    });
  } catch {
    return [];
  }
}

function readSeen(raw: unknown): Seen {
  if (!isObject(raw) || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).filter((e): e is [string, number] => isNumber(e[1])));
}

function readPatched(raw: unknown): Record<string, number> {
  if (!isObject(raw) || Array.isArray(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw).filter((e): e is [string, number] => isNumber(e[1]) && e[1] !== 0),
  );
}

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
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
    (raw.byRobot === undefined || raw.byRobot === true) &&
    (raw.beforeInit === undefined || raw.beforeInit === true) &&
    (raw.robots === undefined ||
      (isObject(raw.robots) && isWireValue(raw.robots.first) && coerceValue(rules, raw.robots.value).ok)) &&
    coerceValue(rules, raw.value).ok
  );
}
