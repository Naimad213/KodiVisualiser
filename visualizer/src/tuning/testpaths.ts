/** The paths the on-robot tuner drives, so a simulated run and a real one compare. */
import type { Waypoint } from "../planner/model";
import type { Kind } from "./advice";

export interface TestPath {
  kind: Kind;
  name: string;
  detail: string;
  waypoints: Waypoint[];
}

export const TEST_PATHS: TestPath[] = [
  {
    kind: "FORWARD",
    name: "Forward 1000 mm",
    detail: "Tune vV, vA and vBr",
    waypoints: [{ x: 0, y: 1000, heading: null }],
  },
  {
    kind: "STRAFE",
    name: "Strafe 1000 mm",
    detail: "Tune hV, hA and hBr",
    waypoints: [{ x: 1000, y: 0, heading: null }],
  },
  {
    kind: "HEADING",
    name: "Turn 90°",
    detail: "Tune rV, rA and rBr",
    waypoints: [{ x: 0, y: 0, heading: 90 }],
  },
  {
    kind: "PATH",
    name: "Square 600 mm",
    detail: "Tune targetR and targetT",
    waypoints: [
      { x: 0, y: 600, heading: null },
      { x: 600, y: 600, heading: null },
      { x: 600, y: 0, heading: null },
      { x: 0, y: 0, heading: 90 },
    ],
  },
];

/** Which test a plan looks like, so the right hints are given. */
export function guessKind(waypoints: readonly Waypoint[]): Kind {
  if (waypoints.length !== 1) return "PATH";
  const { x, y, heading } = waypoints[0];
  const here = Math.hypot(x, y) < 1;
  if (here && heading !== null) return "HEADING";
  if (Math.abs(x) < 1 && Math.abs(y) >= 1) return "FORWARD";
  if (Math.abs(y) < 1 && Math.abs(x) >= 1) return "STRAFE";
  return "PATH";
}
