/**
 * Which config values were edited since the app first saw them, and how to turn
 * them into Java to paste back into the robot's code. Values edited live are
 * lost when the robot restarts, so this is how a good number makes it home.
 */
import type { ConfigField, ConfigGroup, FieldType, WireValue } from "../protocol/messages";

export interface Change {
  group: ConfigGroup;
  field: ConfigField;
  initial: WireValue;
  value: WireValue;
}

/** Fields whose value differs from the first one seen, in the order of the Config tab. */
export function changedFields(
  groups: readonly ConfigGroup[],
  initial: ReadonlyMap<string, WireValue>,
  values: ReadonlyMap<string, WireValue>,
): Change[] {
  const out: Change[] = [];
  for (const group of groups) {
    for (const field of group.fields) {
      if (!initial.has(field.id) || !values.has(field.id)) continue;
      const was = initial.get(field.id)!;
      const now = values.get(field.id)!;
      if (was !== now) out.push({ group, field, initial: was, value: now });
    }
  }
  return out;
}

/** The Java class name as written in source: the last package part, `$` as a dot. */
export function javaClass(group: ConfigGroup): string {
  return group.id.slice(group.id.lastIndexOf(".") + 1).replaceAll("$", ".");
}

/** `Drive.pid.kP`, or `Arm.positions[2]` for an array element. */
export function javaTarget(group: ConfigGroup, field: ConfigField): string {
  return field.path.reduce(
    (text, part) => (/^\d+$/.test(part) ? `${text}[${part}]` : `${text}.${part}`),
    javaClass(group),
  );
}

const NON_FINITE: Record<string, [string, string]> = {
  NaN: ["Float.NaN", "Double.NaN"],
  Infinity: ["Float.POSITIVE_INFINITY", "Double.POSITIVE_INFINITY"],
  "-Infinity": ["Float.NEGATIVE_INFINITY", "Double.NEGATIVE_INFINITY"],
};

function literal(type: FieldType, value: Exclude<WireValue, null>): string {
  if (type === "string") {
    const escaped = String(value)
      .replaceAll("\\", "\\\\")
      .replaceAll('"', '\\"')
      .replaceAll("\n", "\\n")
      .replaceAll("\r", "\\r")
      .replaceAll("\t", "\\t");
    return `"${escaped}"`;
  }
  if (type === "long") return `${value}L`;
  if (type === "float" || type === "double") {
    const special = typeof value === "string" ? NON_FINITE[value] : undefined;
    if (special) return special[type === "float" ? 0 : 1];
    return type === "float" ? `${value}f` : String(value);
  }
  return String(value);
}

/** One line of Java that sets the field to its current value. */
export function javaStatement(change: Change): string {
  const target = javaTarget(change.group, change.field);
  const { type } = change.field;
  if (change.value === null) return `${target} = null;`;
  // The enum's own class is not known here, so this is a comment for the user to finish by hand.
  if (type === "enum") return `// ${target}: set to ${change.value} (write it as EnumClass.${change.value})`;
  return `${target} = ${literal(type, change.value)};`;
}

/** All the changes as Java, grouped by class, ready to paste into a method or the field defaults. */
export function javaLines(changes: readonly Change[]): string {
  return changes.map(javaStatement).join("\n");
}
