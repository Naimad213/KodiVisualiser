/**
 * Mirror a whole path across the field's middle, so a path drawn for one alliance
 * or one half of the field does not have to be drawn again for the other.
 *
 * Waypoints are in the robot's start frame. A reflection turns the start's right
 * into the new start's left, so in both directions the waypoints keep their
 * forward distance and change the sign of the sideways distance and the heading.
 * Only the start pose moves. Mirroring twice gives the original path back.
 */
import { FIELD_SIZE } from "../lib/config/defaults";
import { wrapAngleDeg } from "../pursuit/math";
import type { PathDoc } from "./model";

/** Left and right swap the alliances; top and bottom swap the halves. */
export type MirrorAxis = "leftRight" | "topBottom";

/** Whole millimeters and no -0, as the Start fields show them. */
const whole = (value: number) => Math.round(value) + 0;
/** Degrees in (-180, 180], to two decimals so a heading typed in does not grow digits. */
const degrees = (value: number) => {
  const wrapped = Math.round(wrapAngleDeg(value) * 100) / 100 + 0;
  return wrapped === -180 ? 180 : wrapped;
};

export function mirrorPath(doc: PathDoc, axis: MirrorAxis): PathDoc {
  const { x, y, heading } = doc.start;
  const start =
    axis === "leftRight"
      ? { x: whole(FIELD_SIZE - x), y, heading: degrees(180 - heading) }
      : { x, y: whole(FIELD_SIZE - y), heading: degrees(-heading) };
  return {
    ...doc,
    start,
    waypoints: doc.waypoints.map((w) => ({
      ...w,
      x: -w.x + 0,
      heading: w.heading === null ? null : degrees(-w.heading),
    })),
  };
}

/** The side a left/right mirror sends the path to, for the button's label. */
export const otherAlliance = (doc: PathDoc): "blue" | "red" =>
  doc.start.x < FIELD_SIZE / 2 ? "blue" : "red";

/** The half a top/bottom mirror sends the path to. */
export const otherHalf = (doc: PathDoc): "upper" | "lower" =>
  doc.start.y < FIELD_SIZE / 2 ? "upper" : "lower";
