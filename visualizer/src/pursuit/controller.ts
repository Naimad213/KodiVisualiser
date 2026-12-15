/**
 * Port of KodiPursuit's KodiPID and PursuitController. Feed it the pose, get
 * back field-frame power. Behavior matches the Java step for step; the test
 * compares it with runs recorded from the Java classes.
 */
import {
  angleDiffDeg,
  clamp,
  finiteOr,
  followPoint,
  normalizeDeg360,
} from "./math";
import { missing, type PursuitParams } from "./params";

/** A pose or waypoint: millimeters and degrees. `theta` NaN keeps the heading target. */
export interface Point {
  x: number;
  y: number;
  theta: number;
}

export type Status =
  | "IDLE"
  | "RUNNING"
  | "FINISHED"
  | "TIMED_OUT"
  | "LOCALIZATION_LOST"
  | "KILLED"
  | "NOT_TUNED";

export interface Output {
  x: number;
  y: number;
  /** Positive turns clockwise. */
  r: number;
  heading: number;
  errX: number;
  errY: number;
  errTheta: number;
  dist: number;
  index: number;
  /** The line being followed, from the last waypoint to the one being chased. */
  fromX: number;
  fromY: number;
  targetX: number;
  targetY: number;
  /** The point the robot steers toward. */
  aimX: number;
  aimY: number;
}

const MAX_BAD_POSES = 50;
const MIN_BRAKE_DIST = 1e-3;
const MIN_ACCEL = 1e-3;
const ALPHA = 0.8;

const hasPosition = (p: Point) => Number.isFinite(p.x) && Number.isFinite(p.y);
const isPose = (p: Point) => hasPosition(p) && Number.isFinite(p.theta);

/** An acceleration ramp times an arctan braking curve, one axis. */
export class KodiPID {
  #clock: () => number;
  #accel = MIN_ACCEL;
  #max = 0;
  #tan = 0;
  #start: number;
  #filtered = 0;

  constructor(
    accel: number,
    max: number,
    brake: number,
    clock: () => number,
  ) {
    this.#clock = clock;
    this.update(accel, max, brake);
    this.#start = clock();
  }

  update(accel: number, max: number, brake: number): void {
    this.#accel = Math.max(MIN_ACCEL, finiteOr(accel, MIN_ACCEL));
    this.#max = clamp(finiteOr(max, 0), 0, 1);
    const distance = Math.max(MIN_BRAKE_DIST, finiteOr(brake, MIN_BRAKE_DIST));
    this.#tan = (Math.PI * 0.5) / distance;
  }

  speed(error: number): number {
    const e = finiteOr(error, 0);
    this.#filtered = ALPHA * e + (1 - ALPHA) * this.#filtered;
    const ramp = clamp(this.#accel * (this.#clock() - this.#start), 0, this.#max);
    return clamp(Math.atan(this.#filtered * this.#tan) * ramp, -this.#max, this.#max);
  }

  reset(): void {
    this.#start = this.#clock();
    this.#filtered = 0;
  }
}

export class PursuitController {
  status: Status = "IDLE";
  notTunedReason = "";

  #clock: () => number;
  #out: Output = {
    x: 0,
    y: 0,
    r: 0,
    heading: 0,
    errX: 0,
    errY: 0,
    errTheta: 0,
    dist: 0,
    index: 0,
    fromX: 0,
    fromY: 0,
    targetX: 0,
    targetY: 0,
    aimX: 0,
    aimY: 0,
  };
  #path: Point[] = [];
  #pidH!: KodiPID;
  #pidV!: KodiPID;
  #pidR!: KodiPID;
  #lastGood: Point | null = null;
  #fromX = 0;
  #fromY = 0;
  #theta = 0;
  #index = 0;
  #waypointStart = 0;
  #badPoses = 0;

  /** `clock` gives seconds. */
  constructor(clock: () => number) {
    this.#clock = clock;
  }

  get running(): boolean {
    return this.status === "RUNNING";
  }

  start(waypoints: Point[], from: Point | null, p: PursuitParams): void {
    this.#path = [];
    this.notTunedReason = missing(p);
    if (this.notTunedReason) {
      this.#zero();
      this.status = "NOT_TUNED";
      return;
    }
    this.#path = waypoints.filter(hasPosition);
    this.#lastGood = from && isPose(from) ? from : null;
    this.#badPoses = 0;
    this.#index = 0;
    this.#pidH = new KodiPID(p.hA, p.hV, p.hBr, this.#clock);
    this.#pidV = new KodiPID(p.vA, p.vV, p.vBr, this.#clock);
    this.#pidR = new KodiPID(p.rA, p.rV, p.rBr, this.#clock);
    this.#zero();

    if (this.#path.length === 0 || !this.#lastGood) {
      this.status = this.#path.length === 0 ? "FINISHED" : "LOCALIZATION_LOST";
      return;
    }
    this.#fromX = this.#lastGood.x;
    this.#fromY = this.#lastGood.y;
    this.#theta = this.#lastGood.theta;
    this.#enterWaypoint();
    this.status = "RUNNING";
  }

  update(pose: Point | null, p: PursuitParams): Output {
    const out = this.#out;
    if (this.status !== "RUNNING") return this.#zero();

    if (pose && isPose(pose)) {
      this.#lastGood = pose;
      this.#badPoses = 0;
    } else if (++this.#badPoses > MAX_BAD_POSES || !this.#lastGood) {
      return this.#end("LOCALIZATION_LOST");
    }
    const current = this.#lastGood!;

    if (p.timeoutSec > 0 && this.#clock() - this.#waypointStart > p.timeoutSec) {
      return this.#end("TIMED_OUT");
    }

    const target = this.#path[this.#index];
    this.#pidH.update(p.hA, p.hV, p.hBr);
    this.#pidV.update(p.vA, p.vV, p.vBr);
    this.#pidR.update(p.rA, p.rV, p.rBr);

    const [aimX, aimY] = followPoint(
      this.#fromX,
      this.#fromY,
      target.x,
      target.y,
      current.x,
      current.y,
      p.targetR,
      p.targetT,
    );
    const errX = aimX - current.x;
    const errY = aimY - current.y;
    const errTheta = angleDiffDeg(this.#theta, current.theta);
    const dist = Math.hypot(target.x - current.x, target.y - current.y);

    out.x = finiteOr(this.#pidH.speed(errX), 0);
    out.y = finiteOr(this.#pidV.speed(errY), 0);
    out.r = finiteOr(-this.#pidR.speed(errTheta), 0);
    out.heading = current.theta;
    out.errX = errX;
    out.errY = errY;
    out.errTheta = errTheta;
    out.dist = dist;
    out.index = this.#index;
    out.fromX = this.#fromX;
    out.fromY = this.#fromY;
    out.targetX = target.x;
    out.targetY = target.y;
    out.aimX = aimX;
    out.aimY = aimY;

    const last = this.#index === this.#path.length - 1;
    let reached: boolean;
    if (last || !Number.isNaN(target.theta)) {
      reached = dist <= p.toleranceXY && Math.abs(errTheta) <= p.toleranceR;
      if (reached) {
        this.#pidH.reset();
        this.#pidV.reset();
        this.#pidR.reset();
      }
    } else {
      reached = dist < p.targetR;
    }

    if (reached) {
      this.#fromX = target.x;
      this.#fromY = target.y;
      if (last) {
        this.status = "FINISHED";
        this.#zero();
      } else {
        this.#index++;
        this.#enterWaypoint();
      }
    }
    return out;
  }

  #enterWaypoint(): void {
    const target = this.#path[this.#index];
    if (!Number.isNaN(target.theta)) this.#theta = normalizeDeg360(target.theta);
    this.#waypointStart = this.#clock();
    this.#out.index = this.#index;
  }

  #zero(): Output {
    this.#out.x = this.#out.y = this.#out.r = 0;
    return this.#out;
  }

  #end(status: Status): Output {
    this.status = status;
    return this.#zero();
  }
}
