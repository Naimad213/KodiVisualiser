import { describe, expect, it } from "vitest";
import { FIELD_SIZE } from "../src/lib/config/defaults";
import { createDefaultPath, toField, toPoints, type PathDoc } from "../src/planner/model";
import { mirrorPath, otherAlliance, otherHalf, type MirrorAxis } from "../src/planner/mirror";
import { simulate } from "../src/pursuit/sim";

const doc = (): PathDoc => ({
  ...createDefaultPath(),
  start: { x: 900, y: 300, heading: 90 },
  waypoints: [
    { x: 0, y: 700, heading: null },
    { x: 300, y: 450, heading: 45 },
    { x: -200, y: 600, heading: -135 },
  ],
});

const reflect = (axis: MirrorAxis, p: { x: number; y: number }) =>
  axis === "leftRight" ? { x: FIELD_SIZE - p.x, y: p.y } : { x: p.x, y: FIELD_SIZE - p.y };

const axes: MirrorAxis[] = ["leftRight", "topBottom"];

describe.each(axes)("mirror %s", (axis) => {
  it("gives the original back when done twice", () => {
    const original = doc();
    expect(mirrorPath(mirrorPath(original, axis), axis)).toEqual(original);
  });

  it("puts every waypoint where a mirror would", () => {
    const original = doc();
    const mirrored = mirrorPath(original, axis);
    original.waypoints.forEach((w, i) => {
      const was = reflect(axis, toField(original.start, w.x, w.y));
      const now = toField(mirrored.start, mirrored.waypoints[i].x, mirrored.waypoints[i].y);
      expect(now.x).toBeCloseTo(was.x, 0);
      expect(now.y).toBeCloseTo(was.y, 0);
    });
  });

  it("drives the mirror image of the run", () => {
    const original = doc();
    const mirrored = mirrorPath(original, axis);
    const a = simulate(toPoints(original.waypoints), original.pursuit, original.drive);
    const b = simulate(toPoints(mirrored.waypoints), mirrored.pursuit, mirrored.drive);
    expect(b.status).toBe(a.status);
    expect(b.samples.length).toBe(a.samples.length);
    for (const i of [0, Math.floor(a.samples.length / 2), a.samples.length - 1]) {
      const was = reflect(axis, toField(original.start, a.samples[i].x, a.samples[i].y));
      const now = toField(mirrored.start, b.samples[i].x, b.samples[i].y);
      expect(now.x).toBeCloseTo(was.x, 0);
      expect(now.y).toBeCloseTo(was.y, 0);
    }
  });
});

describe("mirror details", () => {
  it("flips the start heading across each axis", () => {
    expect(mirrorPath(doc(), "leftRight").start).toEqual({ x: 2694, y: 300, heading: 90 });
    expect(mirrorPath(doc(), "topBottom").start).toEqual({ x: 900, y: 3294, heading: -90 });
    const facing = { ...doc(), start: { x: 900, y: 300, heading: 0 } };
    expect(mirrorPath(facing, "leftRight").start.heading).toBe(180);
    expect(mirrorPath(facing, "topBottom").start.heading).toBe(0);
  });

  it("keeps a missing heading missing and does not make -0", () => {
    const mirrored = mirrorPath(doc(), "leftRight").waypoints;
    expect(mirrored[0]).toEqual({ x: 0, y: 700, heading: null });
    expect(Object.is(mirrored[0].x, -0)).toBe(false);
    expect(mirrored[1]).toEqual({ x: -300, y: 450, heading: -45 });
  });

  it("wraps a heading of 180 and names the side it goes to", () => {
    const flat = { ...doc(), waypoints: [{ x: 1, y: 2, heading: 180 }] };
    expect(mirrorPath(flat, "topBottom").waypoints[0].heading).toBe(180);
    expect(otherAlliance(doc())).toBe("blue");
    expect(otherAlliance(mirrorPath(doc(), "leftRight"))).toBe("red");
    expect(otherHalf(doc())).toBe("upper");
    expect(otherHalf(mirrorPath(doc(), "topBottom"))).toBe("lower");
  });
});
