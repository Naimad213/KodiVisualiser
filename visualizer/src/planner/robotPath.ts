/*
 * MOD LOG
 * - 2026-12-28 | 95848eb | pre-release | corners, pathFromRobot: simplify live robot path into local waypoints.
 * - 2026-12-28 | 6caa45f | pre-release | pathFromRobot: return startMoved flag so UI warns when heading was guessed.
 */
/** Turns a path the robot sent into waypoints to edit. */
import { fromField, MAX_WAYPOINTS, type StartPose, type Waypoint } from "./model";

/** Millimeters from the plan's start within which the robot's path starts there too. */
const SAME_START = 50;
/** Millimeters a point may be off the line between its neighbors and still be left out. */
const ON_LINE = 10;

type FieldPoint = [number, number];

/** Where a point is against the leg from `a` to `b`: millimeters off it, and millimeters along it. */
function againstLeg([x, y]: FieldPoint, a: FieldPoint, b: FieldPoint): { off: number; along: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = Math.hypot(dx, dy);
  const ahead = length === 0 ? 0 : ((x - a[0]) * dx + (y - a[1]) * dy) / length;
  const along = Math.max(0, Math.min(length, ahead));
  const t = length === 0 ? 0 : along / length;
  return { off: Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy), along };
}

/**
 * The first and last point and the corners between them. This is
 * Douglas-Peucker, which alone would lose a robot that drives back and forth
 * along one line, so a leg is also split where the points turn back.
 */
function corners(points: FieldPoint[]): FieldPoint[] {
  const keep = new Set([0, points.length - 1]);
  const legs: [number, number][] = [[0, points.length - 1]];
  for (let leg = legs.pop(); leg; leg = legs.pop()) {
    const [from, to] = leg;
    let farthest = -1;
    let most = ON_LINE;
    let front = { index: from, along: 0 };
    let turn = -1;
    for (let i = from + 1; i < to; i++) {
      const { off, along } = againstLeg(points[i], points[from], points[to]);
      if (off > most) {
        most = off;
        farthest = i;
      }
      if (along > front.along) front = { index: i, along };
      else if (turn < 0 && front.along - along > ON_LINE) turn = front.index;
    }
    const split = farthest < 0 ? turn : farthest;
    if (split < 0) continue;
    keep.add(split);
    legs.push([from, split], [split, to]);
  }
  return points.filter((_, i) => keep.has(i));
}

// Adding 0 turns -0 into 0.
const whole = (value: number) => Math.round(value) + 0;

/**
 * `points` are field millimeters. The robot sends no headings, so every waypoint
 * keeps the heading, and a start that moved keeps the plan's, which may be wrong.
 */
export function pathFromRobot(
  points: [number, number][],
  start: StartPose,
): { start: StartPose; startMoved: boolean; waypoints: Waypoint[] } | { error: string } {
  if (points.length === 0) return { error: "The robot's path is empty." };
  const [first, ...rest] = points;
  const from =
    Math.hypot(first[0] - start.x, first[1] - start.y) <= SAME_START
      ? start
      : { ...start, x: whole(first[0]), y: whole(first[1]) };

  const waypoints: Waypoint[] = [];
  // The robot is already at the start, so a point there is a repeat.
  let last = { x: 0, y: 0 };
  for (const [x, y] of corners([[from.x, from.y], ...rest]).slice(1)) {
    const local = fromField(from, { x, y });
    const next = { x: whole(local.x), y: whole(local.y) };
    if (next.x === last.x && next.y === last.y) continue;
    waypoints.push({ ...next, heading: null });
    last = next;
  }

  if (waypoints.length === 0) return { error: "The robot's path has no points past its start." };
  if (waypoints.length > MAX_WAYPOINTS) {
    return { error: `The robot's path needs ${waypoints.length} waypoints. The limit is ${MAX_WAYPOINTS}.` };
  }
  return { start: from, startMoved: from !== start, waypoints };
}
