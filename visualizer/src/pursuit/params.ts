/**
 * The follower's tuning values, with the names KodiConfig uses. The library
 * ships them all at 0; these starting values are the ones its tests use.
 */
export interface PursuitParams {
  targetR: number;
  targetT: number;
  hV: number;
  hA: number;
  hBr: number;
  vV: number;
  vA: number;
  vBr: number;
  rV: number;
  rA: number;
  rBr: number;
  toleranceXY: number;
  toleranceR: number;
  timeoutSec: number;
  /** The robot's velocity filter. Saved and exported, but not simulated. */
  kalmanQ: number;
  kalmanR: number;
  glideDecelFwd: number;
  glideDecelStrafe: number;
}

/** What the simulated robot can do at full power, and how big it is. */
export interface DriveModel {
  /** Millimeters per second. */
  speed: number;
  /** Degrees per second. */
  turnSpeed: number;
  /** Millimeters along the heading. */
  length: number;
  /** Millimeters side to side. */
  width: number;
}

export const TUNED: Readonly<PursuitParams> = {
  targetR: 350,
  targetT: 1.5,
  hV: 0.7,
  hA: 1,
  hBr: 300,
  vV: 0.7,
  vA: 1,
  vBr: 300,
  rV: 0.3,
  rA: 0.5,
  rBr: 30,
  toleranceXY: 30,
  toleranceR: 3,
  timeoutSec: 10,
  kalmanQ: 0.1,
  kalmanR: 1,
  glideDecelFwd: 2000,
  glideDecelStrafe: 3000,
};

export const DEFAULT_DRIVE: Readonly<DriveModel> = {
  speed: 1200,
  turnSpeed: 400,
  length: 406,
  width: 406,
};

/** The values that must be above 0 before the follower will move. */
const REQUIRED = [
  "hV",
  "hA",
  "vV",
  "vA",
  "rV",
  "rA",
  "targetR",
  "targetT",
  "toleranceXY",
  "toleranceR",
] as const;

export const missing = (p: PursuitParams): string =>
  REQUIRED.filter((name) => !(p[name] > 0)).join(", ");
