/**
 * A simulated mecanum robot driven by the follower, in the model the follower's
 * own tests use: wheel powers from the mix, instant response, no inertia.
 */
import { PursuitController, type Point, type Status } from "./controller";
import { KF } from "./kalman";
import {
  closestOnLine,
  fieldToRobot,
  finiteOr,
  glide,
  MIN_LOOKAHEAD_MM,
  mecanumMix,
  normalizeDeg360,
  robotToField,
} from "./math";
import type { DriveModel, PursuitParams } from "./params";

export const STEP_SECONDS = 0.01;
export const MAX_SECONDS = 60;

export interface Sample {
  /** Pose in the robot's start frame: millimeters and degrees. */
  x: number;
  y: number;
  heading: number;
  /** Field-frame power the follower asked for. */
  powerX: number;
  powerY: number;
  powerR: number;
  /** The waypoint being chased. */
  index: number;
  errX: number;
  errY: number;
  errTheta: number;
  dist: number;
  /** Where the robot would coast to a stop, from the filtered velocity. */
  stopX: number;
  stopY: number;
  /** Field-frame velocity in millimeters per second, raw and filtered. */
  vx: number;
  vy: number;
  fvx: number;
  fvy: number;
  /** The line being followed (A to B), where the robot projects onto it (P) and the point it steers toward (F). */
  fromX: number;
  fromY: number;
  targetX: number;
  targetY: number;
  closestX: number;
  closestY: number;
  aimX: number;
  aimY: number;
  /** How far the robot is from the line, and the lookahead that gives. */
  cross: number;
  lookahead: number;
}

export class Simulation {
  x: number;
  y: number;
  heading: number;
  seconds = 0;
  #kx = new KF(0, 0, 0);
  #ky = new KF(0, 0, 0);
  #seeded = false;
  readonly controller = new PursuitController(() => this.seconds);

  constructor(from: Point = { x: 0, y: 0, theta: 0 }) {
    this.x = from.x;
    this.y = from.y;
    this.heading = from.theta;
  }

  get status(): Status {
    return this.controller.status;
  }

  start(waypoints: Point[], params: PursuitParams): void {
    this.controller.start(
      waypoints,
      { x: this.x, y: this.y, theta: this.heading },
      params,
    );
  }

  /** One control step. `stuck` holds the robot still, as against a wall. */
  step(params: PursuitParams, drive: DriveModel, stuck = false): Sample {
    this.seconds += STEP_SECONDS;
    const out = this.controller.update(
      { x: this.x, y: this.y, theta: this.heading },
      params,
    );
    const [right, forward] = fieldToRobot(out.x, out.y, out.heading);
    const [fl, bl, fr, br] = mecanumMix(right, forward, out.r);
    const turn = (fl + bl - fr - br) / 4;
    const [vx, vy] = robotToField(
      ((fl - bl - fr + br) / 4) * drive.speed,
      ((fl + bl + fr + br) / 4) * drive.speed,
      this.heading,
    );
    if (!stuck) {
      this.x += vx * STEP_SECONDS;
      this.y += vy * STEP_SECONDS;
      this.heading = normalizeDeg360(this.heading - turn * drive.turnSpeed * STEP_SECONDS);
    }
    // The robot filters its measured velocity this way before predicting the stop.
    let fvx = vx;
    let fvy = vy;
    if (params.kalmanQ > 0 && params.kalmanR > 0) {
      if (!this.#seeded) {
        this.#kx.reset(vx);
        this.#ky.reset(vy);
        this.#seeded = true;
      }
      this.#kx.setNoise(params.kalmanQ, params.kalmanR);
      this.#ky.setNoise(params.kalmanQ, params.kalmanR);
      fvx = this.#kx.update(vx);
      fvy = this.#ky.update(vy);
    } else {
      this.#seeded = false;
    }
    const [stopX, stopY] = glide(
      this.x,
      this.y,
      this.heading,
      fvx,
      fvy,
      params.glideDecelFwd,
      params.glideDecelStrafe,
    );
    const line = closestOnLine(out.fromX, out.fromY, out.targetX, out.targetY, this.x, this.y);
    const radius = Math.max(MIN_LOOKAHEAD_MM, finiteOr(params.targetR, MIN_LOOKAHEAD_MM));
    return {
      x: this.x,
      y: this.y,
      heading: this.heading,
      powerX: out.x,
      powerY: out.y,
      powerR: out.r,
      index: out.index,
      errX: out.errX,
      errY: out.errY,
      errTheta: out.errTheta,
      dist: out.dist,
      stopX,
      stopY,
      vx,
      vy,
      fvx,
      fvy,
      fromX: out.fromX,
      fromY: out.fromY,
      targetX: out.targetX,
      targetY: out.targetY,
      closestX: line.x,
      closestY: line.y,
      aimX: out.aimX,
      aimY: out.aimY,
      cross: line.distance,
      lookahead: radius + Math.max(0, finiteOr(params.targetT, 0)) * line.distance,
    };
  }
}

export interface Run {
  status: Status;
  samples: Sample[];
}

/** Drive a whole path from its start pose. `RUNNING` means it ran out of time. */
export function simulate(
  waypoints: Point[],
  params: PursuitParams,
  drive: DriveModel,
): Run {
  const sim = new Simulation();
  sim.start(waypoints, params);
  const samples: Sample[] = [];
  const limit = Math.round(MAX_SECONDS / STEP_SECONDS);
  while (sim.controller.running && samples.length < limit) {
    samples.push(sim.step(params, drive));
  }
  return { status: sim.status, samples };
}
