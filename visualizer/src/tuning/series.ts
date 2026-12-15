/**
 * Speed curves for the velocity filter chart: a simulated run with sensor
 * noise added, or a run recorded from the robot, each pushed through the same
 * Kalman filter the robot uses. Millimeters per second and seconds.
 */
import { KF, FILTER_STEP_MS } from "../pursuit/kalman";
import type { Sample } from "../pursuit/sim";
import { STEP_SECONDS } from "../pursuit/sim";

export interface SpeedCurves {
  /** Seconds. */
  t: number[];
  /** The real speed, when it is known (the simulation). */
  truth: number[] | null;
  /** What the sensor reports. */
  raw: number[];
  /** The raw speed after the filter, with the Q and R given. */
  filtered: number[];
}

/** A small seeded generator, so the same noise comes back each time. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A normal random number with mean 0 and the given spread. */
function gaussian(random: () => number, spread: number): number {
  const u = Math.max(random(), 1e-12);
  return spread * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random());
}

/**
 * The simulated run's velocity with noise on each axis, filtered per axis the
 * way the robot does it. Noise of 0 shows the filter's lag alone.
 */
export function simulatedCurves(
  samples: readonly Sample[],
  q: number,
  r: number,
  noise: number,
  seed = 1,
): SpeedCurves {
  const random = seeded(seed);
  const on = q > 0 && r > 0;
  const kx = new KF(q, r, 0);
  const ky = new KF(q, r, 0);
  const curves: SpeedCurves = { t: [], truth: [], raw: [], filtered: [] };
  samples.forEach((s, i) => {
    const nx = s.vx + gaussian(random, noise);
    const ny = s.vy + gaussian(random, noise);
    if (i === 0) {
      kx.reset(nx);
      ky.reset(ny);
    }
    const fx = on ? kx.update(nx) : nx;
    const fy = on ? ky.update(ny) : ny;
    curves.t.push((i + 1) * STEP_SECONDS);
    curves.truth!.push(Math.hypot(s.vx, s.vy));
    curves.raw.push(Math.hypot(nx, ny));
    curves.filtered.push(Math.hypot(fx, fy));
  });
  return curves;
}

/** The robot's loop is much faster than its telemetry, so a reading is held for the steps in between. */
const MAX_HOLD = 50;

/**
 * What the filter would have made of a raw speed recorded from the robot. The
 * robot filters each direction and this filters the speed, so it is a close
 * picture rather than the same numbers.
 */
export function previewFilter(
  t: readonly number[],
  raw: readonly number[],
  q: number,
  r: number,
): number[] {
  if (!(q > 0 && r > 0)) return [...raw];
  const kf = new KF(q, r, 0);
  const out: number[] = [];
  raw.forEach((value, i) => {
    if (i === 0) kf.reset(value);
    const gap = i === 0 ? 1 : ((t[i] - t[i - 1]) * 1000) / FILTER_STEP_MS;
    const steps = Math.min(MAX_HOLD, Math.max(1, Math.round(gap)));
    let filtered = value;
    for (let k = 0; k < steps; k++) filtered = kf.update(value);
    out.push(filtered);
  });
  return out;
}

/** At most `max` evenly spaced indexes of a series of `n`. */
export function thin(n: number, max: number): number[] {
  if (n <= max) return Array.from({ length: n }, (_, i) => i);
  const step = (n - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => Math.round(i * step));
}
