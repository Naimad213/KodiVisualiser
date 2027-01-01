/*
 * MOD LOG
 * - 2027-01-01 | pre-release | pre-release | exportJava (L56): emit bot.kodiPursuit.goTo(...) instead of follower.goTo(...).
 */
/** Java for the KodiPursuit follower. */
import type { PathDoc } from "./model";

/** At most three decimals for normal values, keeping small non-zero values (like kalmanQ) from rounding to 0. */
function number(value: number): string {
  if (value !== 0 && Number.isFinite(value) && Math.abs(value) < 0.001) {
    return String(Number(value.toPrecision(4)));
  }
  const rounded = Math.round(value * 1000) / 1000;
  // A huge value overflows when scaled for rounding; it has no decimals anyway.
  const text = String(Number.isFinite(rounded) ? rounded : value);
  // A whole number past the int range needs to be a double literal.
  return /^-?\d+$/.test(text) && Math.abs(value) > 2147483647 ? `${text}.0` : text;
}

export function exportJava(doc: PathDoc, withTuning: boolean): string {
  const lines: string[] = [];
  const p = doc.pursuit;

  if (withTuning) {
    const row = (a: number, b: number, c: number) => [a, b, c].map(number).join(", ");
    lines.push(
      "// Pursuit values",
      "KodiConfig.setPursuitConstants(",
      `        ${row(p.hV, p.hA, p.hBr)},   // hV, hA, hBr`,
      `        ${row(p.vV, p.vA, p.vBr)},   // vV, vA, vBr`,
      `        ${row(p.rV, p.rA, p.rBr)});   // rV, rA, rBr`,
      `KodiConfig.setTolerance(${[p.toleranceXY, p.toleranceR, p.targetR, p.targetT].map(number).join(", ")});` +
        "   // toleranceXY, toleranceR, targetR, targetT",
      `KodiConfig.timeoutSec = ${number(p.timeoutSec)};`,
      `KodiConfig.kalmanQ = ${number(p.kalmanQ)};`,
      `KodiConfig.kalmanR = ${number(p.kalmanR)};`,
      `KodiConfig.glideDecelFwd = ${number(p.glideDecelFwd)};`,
      `KodiConfig.glideDecelStrafe = ${number(p.glideDecelStrafe)};`,
      "",
    );
  }

  const { x, y, heading } = doc.start;
  lines.push(
    "// Where the robot starts on the field, for KodiVisualizer: millimeters and degrees.",
    `KodiVisualizer.startAt(${[x, y, heading].map(number).join(", ")});`,
    "",
  );

  if (doc.waypoints.length === 0) {
    lines.push("// No waypoints yet.");
  } else {
    lines.push("// Millimeters and degrees from the start pose.");
    const calls = doc.waypoints.map((w) =>
      w.heading === null
        ? `.goTo(${number(w.x)}, ${number(w.y)})`
        : `.goTo(${number(w.x)}, ${number(w.y)}, ${number(w.heading)})`,
    );
    lines.push(`bot.kodiPursuit${calls[0]}`, ...calls.slice(1).map((call) => `        ${call}`));
    lines.push("        .execute();");
  }
  return `${lines.join("\n")}\n`;
}
