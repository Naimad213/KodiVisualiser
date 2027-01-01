/*
 * MOD LOG
 * - 2027-01-01 | pre-release | pre-release | setConstantsJava, isKodiConfig, changeOf, literal: write the card's rows as the body of setConstants(), and doubles past the int range with ".0".
 * - 2027-01-01 | pre-release | pre-release | setConstantsJava, isCallArgument: fill the two KodiConfig calls with the last numbers seen, and name what is still unknown; drop changedFields.
 * - 2027-01-01 | pre-release | pre-release | setConstantsJava, literal: say which numbers are only remembered, take a 0 that was seen for known, and write NUL as \000.
 * - 2027-01-01 | pre-release | pre-release | setConstantsJava: words for remembered numbers that are also true when Init does not set them.
 */
/**
 * Config values as Java to paste back into the robot's code. Values edited live
 * are lost when the robot restarts, so this is how a good number makes it home.
 */
import type { ConfigField, ConfigGroup, FieldType, WireValue } from "../protocol/messages";
import type { SavedEdit } from "./savedEdits";

export interface Change {
  group: ConfigGroup;
  field: ConfigField;
  initial: WireValue;
  value: WireValue;
}

const JAVA_IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const SAFE_INT = /^-?\d+$/;

function safeIdent(part: string): string {
  return JAVA_IDENT.test(part) ? part : part.replace(/[^A-Za-z0-9_$]/g, "_");
}

/** The Java class name as written in source: the last package part, `$` as a dot. */
export function javaClass(group: ConfigGroup): string {
  return group.id
    .slice(group.id.lastIndexOf(".") + 1)
    .split("$")
    .map(safeIdent)
    .join(".");
}

/** `Drive.pid.kP`, or `Arm.positions[2]` for an array element. */
export function javaTarget(group: ConfigGroup, field: ConfigField): string {
  return field.path.reduce(
    (text, part) => (/^\d+$/.test(part) ? `${text}[${part}]` : `${text}.${safeIdent(part)}`),
    javaClass(group),
  );
}

const NON_FINITE: Record<string, [string, string]> = Object.assign(Object.create(null), {
  NaN: ["Float.NaN", "Double.NaN"],
  Infinity: ["Float.POSITIVE_INFINITY", "Double.POSITIVE_INFINITY"],
  "-Infinity": ["Float.NEGATIVE_INFINITY", "Double.NEGATIVE_INFINITY"],
});

/** Java reads digits alone as an int, and refuses them past its range. */
function double(value: number): string {
  const text = String(value);
  return Math.abs(value) > 2147483647 && /^-?\d+$/.test(text) ? `${text}.0` : text;
}

function literal(type: FieldType, value: Exclude<WireValue, null>): string {
  if (type === "string") {
    const escaped = String(value)
      .replaceAll("\\", "\\\\")
      .replaceAll('"', '\\"')
      .replaceAll("\n", "\\n")
      .replaceAll("\r", "\\r")
      .replaceAll("\t", "\\t")
      .replaceAll("\b", "\\b")
      .replaceAll("\f", "\\f")
      // All three digits, or a digit after it would become part of it.
      .replaceAll("\0", "\\000");
    return `"${escaped}"`;
  }
  if (type === "boolean") {
    return value === true ? "true" : "false";
  }
  if (type === "long") {
    const s = String(value);
    return SAFE_INT.test(s) ? `${s}L` : "0L";
  }
  if (type === "int") {
    const n = typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : 0;
    return String(n);
  }
  if (type === "float" || type === "double") {
    if (typeof value === "string" && Object.hasOwn(NON_FINITE, value)) {
      return NON_FINITE[value][type === "float" ? 0 : 1];
    }
    if (typeof value === "number" && Number.isFinite(value)) {
      return type === "float" ? `${value}f` : double(value);
    }
    return type === "float" ? "0.0f" : "0.0";
  }
  return String(value);
}

/** One line of Java that sets the field to its current value. */
export function javaStatement(change: Change): string {
  const target = javaTarget(change.group, change.field);
  const { type } = change.field;
  if (change.value === null) return `${target} = null;`;
  // The enum's own class is not known here, so this is a comment for the user to finish by hand.
  if (type === "enum") {
    const clean = safeIdent(String(change.value).replace(/[\r\n]/g, ""));
    return `// ${target}: set to ${clean} (write it as EnumClass.${clean})`;
  }
  return `${target} = ${literal(type, change.value)};`;
}

/** All the changes as Java, grouped by class, ready to paste into a method or the field defaults. */
export function javaLines(changes: readonly Change[]): string {
  return changes.map(javaStatement).join("\n");
}

/** A saved row in the form the functions above take. */
function changeOf({ id, groupId, groupName, path, type, options, first, value }: SavedEdit): Change {
  return {
    group: { id: groupId, name: groupName, fields: [] },
    field: { id, path, type, value, options },
    initial: first,
    value,
  };
}

/** KodiPursuit's own constants, in whichever package the team keeps them. */
export function isKodiConfig(groupId: string): boolean {
  return groupId === "KodiConfig" || groupId.endsWith(".KodiConfig");
}

const PURSUIT = [
  ["hV", "hA", "hBr"],
  ["vV", "vA", "vBr"],
  ["rV", "rA", "rBr"],
];
const TOLERANCE = ["toleranceXY", "toleranceR", "targetR", "targetT"];

const ARGUMENTS = new Set([...PURSUIT.flat(), ...TOLERANCE]);

/** True for the KodiConfig fields that are set by one of the two calls, not by a line of their own. */
export function isCallArgument(groupId: string, path: readonly string[]): boolean {
  return isKodiConfig(groupId) && ARGUMENTS.has(path.join("."));
}

/**
 * The rows of the Config tab's card as Java to paste into `setConstants()`, class by class.
 * `seen` has the last number of each argument of the two KodiConfig calls, by field id. Without a
 * connection all of `values` is only remembered too.
 */
export function setConstantsJava(
  rows: readonly SavedEdit[],
  values: ReadonlyMap<string, WireValue>,
  seen: Readonly<Record<string, number>> = {},
  connected = true,
): string {
  const isLive = (row: SavedEdit) => !row.byRobot || (connected && values.get(row.id) === row.value);
  const classes = new Map<string, SavedEdit[]>();
  for (const row of rows) {
    const list = classes.get(row.groupId);
    if (list) list.push(row);
    else classes.set(row.groupId, [row]);
  }
  const remembered: string[] = [];
  const code = [...classes]
    .map(([groupId, list]) => {
      if (isKodiConfig(groupId)) {
        const from = (id: string) => number(values.get(id)) || (seen[id] ?? 0);
        const known = (id: string) => from(id) !== 0 || seen[id] === 0;
        const live = (id: string) => connected && number(values.get(id)) !== 0;
        return kodiConfigJava(groupId, list, { from, known, live, isLive }, remembered);
      }
      const changes = list.map((row) => ({ row, change: changeOf(row) }));
      for (const { row, change } of changes) {
        if (!isLive(row)) remembered.push(javaTarget(change.group, change.field));
      }
      return javaLines(changes.map(({ change }) => change));
    })
    .join("\n\n");
  if (remembered.length === 0) return code;
  const names = remembered.join(", ");
  const note = connected
    ? `// Remembered, not what the robot has now: ${names}. Press Init, and if this line stays, check them by hand.`
    : `// Not connected. These are the last values seen from the robot: ${names}.`;
  return `${note}\n${code}`;
}

/** 0 for anything that is not a finite number. */
const number = (value: WireValue | undefined): number =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;

/** Where the arguments without a row come from, by field id. */
interface Source {
  from(id: string): number;
  known(id: string): boolean;
  live(id: string): boolean;
  isLive(row: SavedEdit): boolean;
}

function kodiConfigJava(
  groupId: string,
  rows: readonly SavedEdit[],
  source: Source,
  remembered: string[],
): string {
  const named = new Map(rows.map((row) => [row.path.join("."), row]));
  // To these two methods 0 means "keep what is there", so it also stands for a value that is not known.
  const idOf = (name: string) => `${groupId}/${name}`;
  const argument = (name: string) => {
    const row = named.get(name);
    return double(row ? number(row.value) : source.from(idOf(name)));
  };
  const line = (row: SavedEdit) => javaStatement(changeOf(row));
  const note = (row: SavedEdit) => {
    if (!source.isLive(row)) remembered.push(javaTarget(changeOf(row).group, changeOf(row).field).replace(/^KodiConfig\./, ""));
  };
  /** What is not known, the call, then a line for each row it could only pass as 0. */
  const call = (names: string[], text: () => string) => {
    const used = names.flatMap((name) => named.get(name) ?? []);
    if (used.length === 0) return [];
    for (const name of names) {
      const row = named.get(name);
      if (row) note(row);
      else if (argument(name) !== "0" && !source.live(idOf(name))) remembered.push(name);
    }
    const unknown = names.filter((name) => !named.has(name) && !source.known(idOf(name)));
    const zeros = `// 0 keeps the value the robot has: the app has not seen ${unknown.join(", ")}.`;
    return [
      ...(unknown.length > 0 ? [zeros] : []),
      text(),
      ...used.filter((row) => argument(row.path[0]) === "0").map(line),
    ];
  };
  const calls = [
    ...call(PURSUIT.flat(), () => {
      const lines = PURSUIT.map((names) => `        ${names.map(argument).join(", ")}`);
      return `KodiConfig.applyPursuitConstants(\n${lines.join(",\n")});`;
    }),
    ...call(TOLERANCE, () => `KodiConfig.applyTolerance(${TOLERANCE.map(argument).join(", ")});`),
  ];
  const plain = rows.filter((row) => !isCallArgument(groupId, row.path));
  plain.forEach(note);
  return [...calls, ...plain.map(line)].join("\n");
}
