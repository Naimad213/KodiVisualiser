/** Judging a run, simulated or recorded, the way the on-robot tuner does. */
import { toField, type Waypoint } from "../planner/model";
import type { Sample } from "../pursuit/sim";
import { STEP_SECONDS } from "../pursuit/sim";
import { PathMetrics } from "./metrics";
import { peakSpeed, type Run } from "./recording";

export interface Judged {
  metrics: PathMetrics;
  /** Millimeters per second; NaN when it cannot be told. */
  peakSpeed: number;
  /** Millimeters from the last pose to the last waypoint. */
  finalError: number;
}

const last = (waypoints: readonly Waypoint[]) => waypoints[waypoints.length - 1];

/** The simulated run, measured from its start frame (0, 0, heading 0) to the last waypoint. */
export function judgeSimulation(
  samples: readonly Sample[],
  waypoints: readonly Waypoint[],
): Judged | null {
  const end = last(waypoints);
  if (!end || samples.length === 0) return null;
  const metrics = new PathMetrics({ x: 0, y: 0, theta: 0 }, end.x, end.y, end.heading ?? NaN);
  let fastest = 0;
  samples.forEach((s, i) => {
    metrics.record({ x: s.x, y: s.y, theta: s.heading }, (i + 1) * STEP_SECONDS);
    fastest = Math.max(fastest, Math.hypot(s.vx, s.vy));
  });
  return { metrics, peakSpeed: fastest, finalError: metrics.finalError(end.x, end.y) };
}

/**
 * A run recorded from the robot, measured from the pose it started at. The
 * waypoints count from that pose, as the on-robot tuner drives them.
 */
export function judgeRecording(run: Run, waypoints: readonly Waypoint[]): Judged | null {
  const end = last(waypoints);
  if (!end || run.t.length < 3) return null;
  const start = { x: run.x[0], y: run.y[0], heading: run.heading[0] };
  const target = toField(start, end.x, end.y);
  const theta = end.heading === null ? NaN : start.heading + end.heading;
  const metrics = new PathMetrics({ x: start.x, y: start.y, theta: start.heading }, target.x, target.y, theta);
  run.t.forEach((t, i) => metrics.record({ x: run.x[i], y: run.y[i], theta: run.heading[i] }, t));
  return { metrics, peakSpeed: peakSpeed(run), finalError: metrics.finalError(target.x, target.y) };
}
