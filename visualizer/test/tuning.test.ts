/**
 * The tuning ports against the originals. `golden/tuning.json` holds the
 * results of KodiPursuit's KF, PathMetrics, TuningAdvice and GlideAdvice.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { KF, filterFacts } from "../src/pursuit/kalman";
import { TUNED } from "../src/pursuit/params";
import { simulate } from "../src/pursuit/sim";
import { DEFAULT_DRIVE } from "../src/pursuit/params";
import { toField, toPoints } from "../src/planner/model";
import { adviseGlide, advise, coastDistance, type Kind } from "../src/tuning/advice";
import { PathMetrics } from "../src/tuning/metrics";
import { addSample, emptyRun, leadingNumber, peakSpeed, speedsFrom } from "../src/tuning/recording";
import { previewFilter, seeded, simulatedCurves, thin } from "../src/tuning/series";
import { TEST_PATHS, guessKind } from "../src/tuning/testpaths";

interface Golden {
  kalman: { q: number; r: number; in: number[]; out: number[] }[];
  advice: {
    kind: Kind;
    status: string;
    target: [number, number, number | null];
    variant: number;
    n: number;
    metrics: Record<string, number>;
    advice: string[];
  }[];
  glide: { speed: number; actual: number; decel: number; predicted: number; advice: string[] }[];
}

const golden: Golden = JSON.parse(
  readFileSync(join(import.meta.dirname, "golden/tuning.json"), "utf8"),
);

describe("the Kalman filter", () => {
  it.each(golden.kalman)("matches the Java filter for Q $q and R $r", ({ q, r, in: input, out }) => {
    const filter = new KF(0, 0, 0);
    filter.reset(100);
    filter.setNoise(q, r);
    input.forEach((measurement, i) => expect(filter.update(measurement)).toBeCloseTo(out[i], 9));
  });

  it("settles on the gain it is said to", () => {
    const { gain } = filterFacts(0.1, 1);
    // One more step from a settled filter moves the output by gain times the miss.
    const miss = 5;
    const filter = new KF(0.1, 1, 0);
    for (let i = 0; i < 500; i++) filter.update(0);
    expect(filter.update(miss)).toBeCloseTo(gain * miss, 6);
  });

  it("is off, and says so, while either value is 0", () => {
    expect(filterFacts(0, 1).on).toBe(false);
    expect(filterFacts(1, 0).on).toBe(false);
    const facts = filterFacts(0.1, 1);
    expect(facts.on).toBe(true);
    expect(facts.gain).toBeGreaterThan(0);
    expect(facts.gain).toBeLessThan(1);
    expect(filterFacts(1, 1).settleMs).toBeLessThan(filterFacts(0.01, 1).settleMs);
    expect(filterFacts(1, 1).noiseLeft).toBeGreaterThan(filterFacts(0.01, 1).noiseLeft);
  });
});

describe("the tuning hints", () => {
  const params = { toleranceXY: 30, toleranceR: 3 };

  it.each(golden.advice)("$kind $status variant $variant", (c) => {
    const target = c.target;
    const metrics = new PathMetrics({ x: 0, y: 0, theta: 0 }, target[0], target[1], target[2] ?? NaN);
    const length = Math.hypot(target[0], target[1]);
    const over = [0, 20, 120, 400][c.variant];
    const drift = [0, 10, 90, 300][c.variant];
    const turnOver = [0, 2, 9, 25][c.variant];
    const duration = [1.5, 3, 7, 14][c.variant];
    const ux = length > 0 ? target[0] / length : 0;
    const uy = length > 0 ? target[1] / length : 0;
    for (let i = 0; i <= c.n; i++) {
      const f = i / c.n;
      const tail = f > 0.8 ? Math.sin(((f - 0.8) * Math.PI) / 0.2 / 2) : 0;
      const along = length > 0 ? length * Math.min(1, f * 1.2) + over * tail : 0;
      const theta = target[2] === null ? 0 : 90 * Math.min(1, f * 1.2) + turnOver * tail;
      metrics.record(
        {
          x: ux * along - uy * drift * Math.sin(f * Math.PI),
          y: uy * along + ux * drift * Math.sin(f * Math.PI),
          theta,
        },
        duration * f,
      );
    }
    expect(metrics.length).toBeCloseTo(c.metrics.length, 9);
    expect(metrics.turn).toBeCloseTo(c.metrics.turn, 9);
    expect(metrics.overshoot).toBeCloseTo(c.metrics.overshoot, 6);
    expect(metrics.crossTrack).toBeCloseTo(c.metrics.cross, 6);
    expect(metrics.headingOvershoot).toBeCloseTo(c.metrics.headingOvershoot, 6);
    expect(metrics.duration).toBeCloseTo(c.metrics.duration, 9);
    expect(metrics.finalError(target[0], target[1])).toBeCloseTo(c.metrics.finalError, 6);
    expect(advise(c.kind, c.status as never, metrics, params)).toEqual(c.advice);
  });

  it.each(golden.glide)("glide at $speed mm/s coasting $actual mm", (c) => {
    expect(adviseGlide("glideDecelFwd", c.speed, c.actual, c.predicted, c.decel)).toEqual(c.advice);
    expect(coastDistance(c.speed, c.decel)).toBeCloseTo(c.predicted, 9);
  });
});

describe("the test paths", () => {
  it("are what the on-robot tuner drives", () => {
    expect(TEST_PATHS.map((t) => t.kind)).toEqual(["FORWARD", "STRAFE", "HEADING", "PATH"]);
    for (const test of TEST_PATHS) expect(guessKind(test.waypoints)).toBe(test.kind);
  });

  it.each(TEST_PATHS)("$name finishes with the tuned values", ({ kind, waypoints }) => {
    const run = simulate(toPoints(waypoints), TUNED, DEFAULT_DRIVE);
    expect(run.status).toBe("FINISHED");
    const last = waypoints.at(-1)!;
    const target = [last.x, last.y, last.heading ?? NaN] as const;
    const metrics = new PathMetrics({ x: 0, y: 0, theta: 0 }, target[0], target[1], target[2]);
    run.samples.forEach((s, i) => metrics.record({ x: s.x, y: s.y, theta: s.heading }, (i + 1) * 0.01));
    expect(advise(kind, run.status, metrics, TUNED).length).toBeGreaterThan(0);
  });

  it("guesses a whole path for anything else", () => {
    expect(guessKind([])).toBe("PATH");
    expect(guessKind([{ x: 300, y: 400, heading: null }])).toBe("PATH");
  });
});

describe("the speed curves", () => {
  const run = simulate(toPoints(TEST_PATHS[0].waypoints), TUNED, DEFAULT_DRIVE);

  it("is the same every time and follows the real speed when there is no noise", () => {
    const a = simulatedCurves(run.samples, 0.1, 1, 80, 3);
    const b = simulatedCurves(run.samples, 0.1, 1, 80, 3);
    expect(a.raw).toEqual(b.raw);
    const clean = simulatedCurves(run.samples, 0.1, 1, 0);
    expect(clean.raw).toEqual(clean.truth);
  });

  it("smooths the noise and lags the real speed", () => {
    const noisy = simulatedCurves(run.samples, 0.1, 1, 80, 3);
    const spread = (values: number[], truth: number[]) =>
      Math.sqrt(values.reduce((sum, v, i) => sum + (v - truth[i]) ** 2, 0) / values.length);
    expect(spread(noisy.filtered, noisy.truth!)).toBeLessThan(spread(noisy.raw, noisy.truth!));
  });

  it("passes the raw speed through while either value is 0", () => {
    const off = simulatedCurves(run.samples, 0, 1, 80, 3);
    expect(off.filtered).toEqual(off.raw);
    expect(previewFilter([0, 1, 2], [1, 2, 3], 0, 1)).toEqual([1, 2, 3]);
  });

  it("holds a slow reading for the robot's faster loop", () => {
    const slow = previewFilter([0, 0.1], [0, 100], 0.1, 1);
    const fast = previewFilter([0, 0.01], [0, 100], 0.1, 1);
    expect(slow[1]).toBeGreaterThan(fast[1]);
    expect(slow[1]).toBeLessThanOrEqual(100);
  });

  it("draws a thinned series with both ends", () => {
    expect(thin(5, 10)).toEqual([0, 1, 2, 3, 4]);
    const picked = thin(1000, 100);
    expect(picked).toHaveLength(100);
    expect([picked[0], picked.at(-1)]).toEqual([0, 999]);
    const random = seeded(7);
    expect(random()).toBeGreaterThanOrEqual(0);
  });
});

describe("a recorded run", () => {
  it("reads the speeds the tuner prints and the ones the library sends", () => {
    expect(leadingNumber("812 mm/s   peak 900")).toBe(812);
    expect(leadingNumber("-3.5e2")).toBe(-350);
    expect(leadingNumber("fast")).toBeNaN();
    expect(
      speedsFrom([
        { key: "Raw speed", value: "812 mm/s   peak 900" },
        { key: "filteredSpeed", value: "790.5" },
      ]),
    ).toEqual({ raw: 812, filtered: 790.5 });
    expect(speedsFrom([{ key: "Speed", value: "5" }])).toEqual({ raw: NaN, filtered: NaN });
  });

  it("measures the peak speed from positions at least a tenth of a second apart", () => {
    const run = emptyRun();
    for (let i = 0; i <= 20; i++) {
      addSample(run, 1000 + i * 50, { x: i * 25, y: 0, heading: 0 }, []);
    }
    // 25 mm every 50 ms is 500 mm/s.
    expect(peakSpeed(run)).toBeCloseTo(500, 6);
    expect(run.t[0]).toBe(0);
    expect(peakSpeed(emptyRun())).toBeNaN();
  });

  it("stops taking samples when full", () => {
    const run = emptyRun();
    let taken = 0;
    for (let i = 0; i < 6100; i++) if (addSample(run, i, { x: 0, y: 0, heading: 0 }, [])) taken++;
    expect(taken).toBe(6000);
  });
});

describe("judging a run", () => {
  it("measures a simulated forward line", async () => {
    const { judgeSimulation, judgeRecording } = await import("../src/tuning/judge");
    const test = TEST_PATHS[0];
    const run = simulate(toPoints(test.waypoints), TUNED, DEFAULT_DRIVE);
    const judged = judgeSimulation(run.samples, test.waypoints)!;
    expect(judged.metrics.length).toBeCloseTo(1000, 6);
    expect(judged.finalError).toBeLessThanOrEqual(TUNED.toleranceXY);
    expect(judged.peakSpeed).toBeGreaterThan(100);
    expect(judged.peakSpeed).toBeLessThanOrEqual(DEFAULT_DRIVE.speed * 1.0001);
    expect(judgeSimulation([], test.waypoints)).toBeNull();
    expect(judgeSimulation(run.samples, [])).toBeNull();

    // The same run with the robot started at another pose: the line is judged from where it started.
    const begin = { x: 500, y: 700, heading: -90 };
    const recorded = emptyRun();
    run.samples.forEach((s, i) => {
      const at = toField(begin, s.x, s.y);
      addSample(recorded, i * 10, { x: at.x, y: at.y, heading: ((begin.heading + s.heading) * Math.PI) / 180 }, []);
    });
    const again = judgeRecording(recorded, test.waypoints)!;
    expect(again.metrics.length).toBeCloseTo(1000, 0);
    // The first recorded pose is a step after the start, so the figures agree to within that step.
    expect(again.finalError).toBeCloseTo(judged.finalError, 0);
    expect(again.metrics.crossTrack).toBeCloseTo(judged.metrics.crossTrack, 0);
    expect(judgeRecording(emptyRun(), test.waypoints)).toBeNull();
  });
});
