/**
 * Port of KodiPursuit's PathMetrics: how well a run went, measured against the
 * straight line from where it started to the last waypoint. Millimeters,
 * degrees and seconds, in any one frame.
 */
import { EPSILON, angleDiffDeg } from "../pursuit/math";
import type { Point } from "../pursuit/controller";

export class PathMetrics {
  readonly length: number;
  readonly turn: number;
  #sx: number;
  #sy: number;
  #startTheta: number;
  #ux: number;
  #uy: number;
  #maxOvershoot = 0;
  #maxCross = 0;
  #maxHeadingOvershoot = 0;
  #lastX: number;
  #lastY: number;
  #firstTime = NaN;
  #lastTime = 0;

  /** `targetTheta` NaN means the run has no heading to reach. */
  constructor(start: Point, targetX: number, targetY: number, targetTheta: number) {
    this.#sx = start.x;
    this.#sy = start.y;
    this.#startTheta = start.theta;
    const dx = targetX - start.x;
    const dy = targetY - start.y;
    this.length = Math.hypot(dx, dy);
    this.#ux = this.length > EPSILON ? dx / this.length : 0;
    this.#uy = this.length > EPSILON ? dy / this.length : 0;
    this.turn = Number.isNaN(targetTheta) ? 0 : angleDiffDeg(targetTheta, start.theta);
    this.#lastX = start.x;
    this.#lastY = start.y;
  }

  record(pose: Point, timeSec: number): void {
    if (Number.isNaN(this.#firstTime)) this.#firstTime = timeSec;
    this.#lastTime = timeSec;
    this.#lastX = pose.x;
    this.#lastY = pose.y;
    if (this.length > EPSILON) {
      const rx = pose.x - this.#sx;
      const ry = pose.y - this.#sy;
      const along = rx * this.#ux + ry * this.#uy;
      const cross = Math.abs(rx * this.#uy - ry * this.#ux);
      this.#maxOvershoot = Math.max(this.#maxOvershoot, along - this.length);
      this.#maxCross = Math.max(this.#maxCross, cross);
    }
    if (Math.abs(this.turn) > EPSILON) {
      const progress = angleDiffDeg(pose.theta, this.#startTheta);
      this.#maxHeadingOvershoot = Math.max(
        this.#maxHeadingOvershoot,
        Math.sign(this.turn) * progress - Math.abs(this.turn),
      );
    }
  }

  get overshoot(): number {
    return Math.max(0, this.#maxOvershoot);
  }

  get crossTrack(): number {
    return this.#maxCross;
  }

  get headingOvershoot(): number {
    return Math.max(0, this.#maxHeadingOvershoot);
  }

  get duration(): number {
    return Number.isNaN(this.#firstTime) ? 0 : this.#lastTime - this.#firstTime;
  }

  finalError(targetX: number, targetY: number): number {
    return Math.hypot(targetX - this.#lastX, targetY - this.#lastY);
  }
}
