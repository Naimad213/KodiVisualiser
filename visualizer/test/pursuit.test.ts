/**
 * The port against the original. `golden/pursuit.json` holds closed-loop runs
 * recorded from the KodiPursuit Java classes.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Simulation } from "../src/pursuit/sim";
import { DEFAULT_DRIVE, TUNED, missing, type PursuitParams } from "../src/pursuit/params";
import { followPoint, mecanumMix, wrapAngleDeg } from "../src/pursuit/math";

interface Recorded {
  name: string;
  start: [number, number, number];
  waypoints: [number, number, number | null][];
  stuck: boolean;
  maxSteps: number;
  status: string;
  steps: number;
  rows: number[][];
}

const runs: Recorded[] = JSON.parse(
  readFileSync(join(import.meta.dirname, "golden/pursuit.json"), "utf8"),
);

/** The two runs that were recorded with other values than the tuned ones. */
const CHANGES: Record<string, Partial<PursuitParams>> = {
  "timeout when stuck": { timeoutSec: 2 },
  "full power needs normalising": { hV: 1, vV: 1, rV: 1, hA: 5, vA: 5, rA: 5 },
};

describe("the port drives like the Java follower", () => {
  it.each(runs)("$name", (run) => {
    // The recorded runs predate the velocity filter, so it is off here: the stop point is then the raw one.
    const params = { ...TUNED, kalmanQ: 0, kalmanR: 0, ...CHANGES[run.name] };
    const [x, y, theta] = run.start;
    const sim = new Simulation({ x, y, theta });
    sim.start(
      run.waypoints.map(([wx, wy, wt]) => ({ x: wx, y: wy, theta: wt ?? NaN })),
      params,
    );
    const rows = new Map(run.rows.map((row) => [row[0], row]));
    let steps = 0;
    while (sim.controller.running && steps < run.maxSteps) {
      const s = sim.step(params, DEFAULT_DRIVE, run.stuck);
      const want = rows.get(steps);
      if (want) {
        const got = [steps, s.x, s.y, s.heading, s.powerX, s.powerY, s.powerR, s.index, s.stopX, s.stopY];
        got.forEach((value, column) => expect(value, `step ${steps}, column ${column}`).toBeCloseTo(want[column], 6));
        rows.delete(steps);
      }
      steps++;
    }
    expect(sim.status).toBe(run.status);
    expect(steps).toBe(run.steps);
    expect([...rows.keys()]).toEqual([]);
  });
});

describe("pursuit pieces", () => {
  it("refuses to move until the required values are set", () => {
    const zero = Object.fromEntries(Object.keys(TUNED).map((k) => [k, 0])) as unknown as PursuitParams;
    expect(missing(zero)).toBe("hV, vV, rV, targetR, targetT, toleranceXY, toleranceR");
    const sim = new Simulation();
    sim.start([{ x: 500, y: 0, theta: NaN }], zero);
    expect(sim.status).toBe("NOT_TUNED");
    expect(sim.step(zero, DEFAULT_DRIVE)).toMatchObject({ x: 0, y: 0, powerX: 0, powerY: 0 });
  });

  it("looks further ahead the further it is from the line", () => {
    expect(followPoint(0, 0, 2000, 0, 0, 0, 350, 1.5)).toEqual([350, 0]);
    expect(followPoint(0, 0, 2000, 0, 0, 100, 350, 1.5)).toEqual([500, 0]);
    expect(followPoint(0, 0, 2000, 0, 1800, 0, 350, 1.5)).toEqual([2000, 0]);
  });

  it("scales wheel powers so none exceeds one", () => {
    expect(mecanumMix(1, 1, 0)).toEqual([1, 0, 0, 1]);
  });

  it("wraps angles the way MathUtil does", () => {
    expect(wrapAngleDeg(190)).toBe(-170);
    expect(wrapAngleDeg(180)).toBe(180);
    expect(wrapAngleDeg(-180)).toBe(-180);
    expect(wrapAngleDeg(540)).toBe(180);
  });
});
