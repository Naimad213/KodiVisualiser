/** A run recorded from the robot's telemetry. Field millimeters, degrees, seconds. */
import type { TelemetryEntry } from "../protocol/messages";

export const RECORD_LIMIT = 6000;

export interface Run {
  /** Seconds since the first sample. */
  t: number[];
  x: number[];
  y: number[];
  /** Counterclockwise from the field's +x. */
  heading: number[];
  /** The robot's own speed readings, NaN where it did not report one. */
  raw: number[];
  filtered: number[];
  /** The robot's clock at the first sample, in milliseconds. */
  origin: number;
}

export const emptyRun = (): Run => ({
  t: [],
  x: [],
  y: [],
  heading: [],
  raw: [],
  filtered: [],
  origin: NaN,
});

/** The leading number of an entry such as "812 mm/s   peak 900", or NaN. */
export function leadingNumber(value: string): number {
  const match = /^\s*(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)/i.exec(value);
  return match ? Number(match[1]) : NaN;
}

/** Entries named rawSpeed and filteredSpeed, or "Raw speed" and "Filtered speed" as the tuner prints them. */
export function speedsFrom(entries: readonly TelemetryEntry[]): { raw: number; filtered: number } {
  const find = (word: "raw" | "filtered") => {
    const entry = entries.find((e) => new RegExp(`^${word}[ _-]?speed$`, "i").test(e.key.trim()));
    return entry ? leadingNumber(entry.value) : NaN;
  };
  return { raw: find("raw"), filtered: find("filtered") };
}

/** Add a sample; false once the run is full. */
export function addSample(
  run: Run,
  timeMs: number,
  pose: { x: number; y: number; heading: number },
  entries: readonly TelemetryEntry[],
): boolean {
  if (run.t.length >= RECORD_LIMIT) return false;
  if (Number.isNaN(run.origin)) run.origin = timeMs;
  const speeds = speedsFrom(entries);
  run.t.push((timeMs - run.origin) / 1000);
  run.x.push(pose.x);
  run.y.push(pose.y);
  run.heading.push((pose.heading * 180) / Math.PI);
  run.raw.push(speeds.raw);
  run.filtered.push(speeds.filtered);
  return true;
}

/** The fastest the robot moved, from positions at least 0.1 s apart. NaN for a run too short to tell. */
export function peakSpeed(run: Run): number {
  let best = NaN;
  let j = 0;
  for (let i = 0; i < run.t.length; i++) {
    while (j < i && run.t[i] - run.t[j + 1] >= 0.1) j++;
    if (run.t[i] - run.t[j] < 0.1) continue;
    const speed = Math.hypot(run.x[i] - run.x[j], run.y[i] - run.y[j]) / (run.t[i] - run.t[j]);
    if (!(speed <= best)) best = speed;
  }
  return best;
}

/** Peak of the numbers that are real, or NaN when none are. */
export const peakOf = (values: readonly number[]) =>
  values.reduce((best, v) => (Number.isFinite(v) && !(v <= best) ? v : best), NaN);
