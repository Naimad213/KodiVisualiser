import { describe, expect, it } from "vitest";
import { fromField, MAX_WAYPOINTS, toField, type StartPose } from "../src/planner/model";
import { pathFromRobot } from "../src/planner/robotPath";
import { AppState } from "../src/view/app.svelte";

type Points = [number, number][];
const start: StartPose = { x: 900, y: 300, heading: 90 };

const read = (points: Points, from = start) => {
  const result = pathFromRobot(points, from);
  if ("error" in result) throw new Error(result.error);
  return result;
};

/** How far a point is from the nearest leg. */
function distance([x, y]: [number, number], corners: { x: number; y: number }[]): number {
  return Math.min(
    ...corners.slice(1).map((b, i) => {
      const a = corners[i];
      const [dx, dy] = [b.x - a.x, b.y - a.y];
      const along = ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy);
      const t = Math.max(0, Math.min(1, along));
      return Math.hypot(x - a.x - t * dx, y - a.y - t * dy);
    }),
  );
}

describe("a path from the robot", () => {
  it("keeps only the end of a straight line", () => {
    const points: Points = Array.from({ length: 101 }, (_, i) => [900 + (i % 2) * 5, 300 + i * 10]);
    expect(read(points)).toEqual({
      start,
      startMoved: false,
      waypoints: [{ x: 0, y: 1000, heading: null }],
    });
  });

  it("keeps the corners", () => {
    expect(read([[900, 300], [900, 1000], [1600, 1000]]).waypoints).toEqual([
      { x: 0, y: 700, heading: null },
      { x: 700, y: 700, heading: null },
    ]);
  });

  it("keeps the turning point of a path that comes back", () => {
    expect(read([[900, 300], [900, 1300], [900, 800]]).waypoints).toEqual([
      { x: 0, y: 1000, heading: null },
      { x: 0, y: 500, heading: null },
    ]);
  });

  it("keeps going back and forth along one line", () => {
    const there = Array.from({ length: 101 }, (_, i): [number, number] => [900, 300 + i * 10]);
    const back = Array.from({ length: 50 }, (_, i): [number, number] => [900, 1290 - i * 10]);
    const on = Array.from({ length: 100 }, (_, i): [number, number] => [900, 810 + i * 10]);
    expect(read([...there, ...back, ...on]).waypoints.map((w) => w.y)).toEqual([1000, 500, 1500]);
  });

  it("thins a dense curve but stays on it", () => {
    const curve: Points = Array.from({ length: 1001 }, (_, i) => {
      const angle = (i / 1000) * Math.PI;
      return [1900 - 1000 * Math.cos(angle), 300 + 1000 * Math.sin(angle)];
    });
    const { waypoints } = read(curve);
    expect(waypoints.length).toBeGreaterThan(5);
    expect(waypoints.length).toBeLessThan(40);
    const corners = [start, ...waypoints.map((w) => toField(start, w.x, w.y))];
    for (const point of curve) expect(distance(point, corners)).toBeLessThan(11);
    expect(waypoints.at(-1)).toEqual({ x: 2000, y: 0, heading: null });
  });

  it.each([0, 37, -135])("measures from a start facing %d", (heading) => {
    const from = { x: 1000, y: 1500, heading };
    const corners: Points = [[1000, 1500], [1500, 1500], [1500, 2200]];
    const { waypoints } = read(corners, from);
    expect(waypoints).toHaveLength(2);
    waypoints.forEach((w, i) => {
      const [x, y] = corners[i + 1];
      const exact = fromField(from, { x, y });
      expect(Math.abs(w.x - exact.x)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(w.y - exact.y)).toBeLessThanOrEqual(0.5);
      expect(Number.isInteger(w.x) && Number.isInteger(w.y)).toBe(true);
      expect(Object.is(w.x, -0) || Object.is(w.y, -0)).toBe(false);
    });
  });

  it("keeps the plan's start up to 50 mm away, and moves it beyond that", () => {
    expect(read([[950, 300], [900, 1300]])).toEqual({
      start,
      startMoved: false,
      waypoints: [{ x: 0, y: 1000, heading: null }],
    });
    expect(read([[951.4, 299.6], [951, 1300]])).toEqual({
      start: { x: 951, y: 300, heading: 90 },
      startMoved: true,
      waypoints: [{ x: 0, y: 1000, heading: null }],
    });
  });

  it("drops points that repeat", () => {
    const points: Points = [[900, 300], [900, 300], [900, 1000], [900, 1000], [1600, 1000], [1600, 1000.2]];
    expect(read(points).waypoints).toEqual([
      { x: 0, y: 700, heading: null },
      { x: 700, y: 700, heading: null },
    ]);
  });

  it("refuses a path with nowhere to go", () => {
    const nothing: Points[] = [[], [[900, 300]], [[2000, 2000]], [[900, 300], [900, 300]]];
    for (const points of nothing) expect(pathFromRobot(points, start)).toHaveProperty("error");
  });

  it("allows 500 waypoints and no more", () => {
    const zigzag = (count: number): Points => [
      [900, 300],
      ...Array.from({ length: count }, (_, i): [number, number] => [i % 2 ? 900 : 1900, 300 + (i + 1) * 5]),
    ];
    expect(read(zigzag(MAX_WAYPOINTS)).waypoints).toHaveLength(500);
    const result = pathFromRobot(zigzag(MAX_WAYPOINTS + 1), start);
    expect(result).toHaveProperty("error", expect.stringContaining("500"));
  });
});

describe("using the robot's path in the plan", () => {
  it("is one undo step and keeps the pursuit and drive values", () => {
    const app = new AppState();
    const before = app.project.doc;
    app.select(2);
    app.playback.percent = 50;
    expect(app.useRobotPath({ id: "auto", points: [[1000, 1000], [1000, 1500]] }).ok).toBe(true);
    expect(app.project.doc).toEqual({
      ...before,
      start: { x: 1000, y: 1000, heading: 90 },
      waypoints: [{ x: 0, y: 500, heading: null }],
    });
    expect(app.selected).toBe(0);
    expect(app.playback.percent).toBe(0);
    app.project.undo();
    expect(app.project.doc).toBe(before);
    expect(app.project.canUndo).toBe(false);
  });

  it("changes nothing when the path cannot be used", () => {
    const app = new AppState();
    const before = app.project.doc;
    expect(app.useRobotPath({ id: "auto", points: [[1, 1]] })).toEqual({
      ok: false,
      text: "The robot's path has no points past its start.",
    });
    expect(app.project.doc).toBe(before);
    expect(app.project.canUndo).toBe(false);
  });

  it("says when the start moved, and that its heading is a guess", () => {
    const app = new AppState();
    app.setStart({ x: 100, y: 100, heading: 90 });
    expect(app.useRobotPath({ id: "auto", points: [[900, 600], [900, 1600]] })).toEqual({
      ok: true,
      startMoved: true,
      text: "The start moved to 900, 600. Its heading stays 90°, because the robot does not send one: check it.",
    });
    expect(app.useRobotPath({ id: "auto", points: [[910, 600], [900, 1600]] })).toEqual({
      ok: true,
      startMoved: false,
      text: "Took 1 waypoint from the robot. The start did not move.",
    });
  });
});
