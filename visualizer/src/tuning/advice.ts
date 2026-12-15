/**
 * Port of KodiPursuit's TuningAdvice and GlideAdvice: the plain-language hints
 * the on-robot tuner prints, with the same thresholds and wording.
 */
import type { Status } from "../pursuit/controller";
import type { PursuitParams } from "../pursuit/params";
import type { PathMetrics } from "./metrics";

export type Kind = "FORWARD" | "STRAFE" | "HEADING" | "PATH";

export const KIND_NAMES: Record<Kind, string> = {
  FORWARD: "Forward line",
  STRAFE: "Strafe line",
  HEADING: "Turn in place",
  PATH: "Whole path",
};

type Judged = Pick<PursuitParams, "toleranceXY" | "toleranceR">;

const mm = (v: number) => v.toFixed(0);

export function advise(
  kind: Kind,
  status: Status,
  m: PathMetrics,
  p: Judged,
): string[] {
  if (status === "TIMED_OUT") {
    return [
      "TIMED OUT: the robot never arrived. Check motor directions (test 1) and that the pose axes match (test 2); otherwise the tolerance is too tight or the max speed too low.",
    ];
  }
  if (status === "LOCALIZATION_LOST") {
    return [
      "LOCALIZATION LOST: check the Pinpoint / odometry wiring and run the localization check (test 2).",
    ];
  }
  if (status === "KILLED") return ["Stopped by you."];

  const out: string[] = [];
  switch (kind) {
    case "FORWARD":
    case "STRAFE": {
      const forward = kind === "FORWARD";
      const v = forward ? "vV" : "hV";
      const br = forward ? "vBr" : "hBr";
      const a = forward ? "vA" : "hA";
      if (m.overshoot > Math.max(1.5 * p.toleranceXY, 0.03 * m.length)) {
        out.push(`Overshot by ${mm(m.overshoot)} mm: raise ${br} (brake earlier) or lower ${v}.`);
      }
      if (m.crossTrack > Math.max(2 * p.toleranceXY, 0.08 * m.length)) {
        out.push(
          `Drifted ${mm(m.crossTrack)} mm sideways: raise targetT, or check the strafe/forward wheel balance and the pose axes (test 2).`,
        );
      }
      if (m.duration > 4 + m.length / 500) {
        out.push(`Slow (${m.duration.toFixed(1)} s): raise ${v} or ${a}.`);
      }
      break;
    }
    case "HEADING":
      if (m.headingOvershoot > Math.max(2 * p.toleranceR, 5)) {
        out.push(
          `Overshot the turn by ${m.headingOvershoot.toFixed(1)} deg: raise rBr or lower rV.`,
        );
      }
      if (m.duration > 3) {
        out.push(`Slow turn (${m.duration.toFixed(1)} s): raise rV or rA.`);
      }
      break;
    case "PATH":
      if (m.overshoot > 2 * p.toleranceXY) {
        out.push(
          `Overshot by ${mm(m.overshoot)} mm at the end: raise hBr/vBr or lower hV/vV.`,
        );
      }
      out.push(
        "Corners too wide? Lower targetR. Wobbling along the line? Raise targetR or lower targetT.",
      );
      break;
  }
  if (out.length === 0) out.push("Looks good - no change needed.");
  return out;
}

/** Below this speed at the cut, a coast says nothing about the deceleration. */
export const GLIDE_MIN_SPEED = 200;
/** A prediction this close to the real coast is good enough. */
export const GLIDE_TOLERANCE = 0.15;
const MIN_ACTUAL_MM = 5;

export function adviseGlide(
  setting: string,
  speed: number,
  actual: number,
  predicted: number,
  currentDecel: number,
): string[] {
  if (!(speed >= GLIDE_MIN_SPEED)) {
    const shown = Number.isFinite(speed) ? speed : 0;
    return [
      `Speed was only ${mm(shown)} mm/s at the cut (need ${mm(GLIDE_MIN_SPEED)}). Check the localization, then run again.`,
    ];
  }
  const real = Math.max(MIN_ACTUAL_MM, Math.abs(actual));
  const guess = Math.abs(predicted);
  const suggested = Math.round((speed * speed) / (2 * real) / 10) * 10;
  if (Math.abs(guess - real) <= GLIDE_TOLERANCE * real) {
    return [`${setting} is good: coasted ${mm(real)} mm, predicted ${mm(guess)} mm. No change.`];
  }
  return [
    `Coasted ${mm(real)} mm but ${setting} predicted ${mm(guess)} mm: set ${setting} to ${mm(suggested)} (now ${mm(currentDecel)}).`,
  ];
}

/** How far the robot coasts from `speed` with this deceleration, in millimeters. */
export const coastDistance = (speed: number, decel: number) =>
  decel > 0 ? (speed * speed) / (2 * decel) : 0;
