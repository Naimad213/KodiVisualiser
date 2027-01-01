import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { exportJava } from "../src/planner/export";
import {
  createDefaultPath,
  fileName,
  fromField,
  parsePath,
  serializePath,
  toField,
  type PathDoc,
} from "../src/planner/model";

interface Frame {
  start: [number, number, number];
  local: [number, number, number];
  field: [number, number, number];
}

const frames: Frame[] = JSON.parse(
  readFileSync(join(import.meta.dirname, "../../protocol/fixtures/frames.json"), "utf8"),
);

describe("field and start frames", () => {
  it.each(frames)("start $start, local $local", ({ start, local, field }) => {
    const from = { x: start[0], y: start[1], heading: start[2] };
    const there = toField(from, local[0], local[1]);
    expect(there.x).toBeCloseTo(field[0], 9);
    expect(there.y).toBeCloseTo(field[1], 9);
    const back = fromField(from, there);
    expect(back.x).toBeCloseTo(local[0], 9);
    expect(back.y).toBeCloseTo(local[1], 9);
  });
});

const load = (text: string): PathDoc => {
  const result = parsePath(text);
  if (!result.ok) throw new Error(result.error);
  return result.doc;
};

describe("path files", () => {
  it("round-trips, keeping keys it does not know", () => {
    const text = JSON.stringify({
      format: "kodi-path",
      version: 2,
      note: "team note",
      start: { x: 10, y: 20, heading: 0, label: "left" },
      waypoints: [{ x: 1, y: 2, heading: null, action: "intake" }, { x: 3, y: 4 }],
      pursuit: { targetR: 200, custom: 5 },
      drive: {},
    });
    const once = load(text);
    const twice = load(serializePath(once));
    expect(twice).toEqual(once);
    expect(twice).toMatchObject({
      note: "team note",
      start: { label: "left" },
      waypoints: [{ action: "intake" }, { heading: null }],
      pursuit: { targetR: 200, custom: 5, hV: 0.7 },
      drive: { speed: 1200 },
    });
  });

  it("converts a version 1 file from inches", () => {
    const doc = load(
      JSON.stringify({
        format: "kodi-path",
        version: 1,
        start: { x: 36, y: 12, heading: 90 },
        waypoints: [{ x: 600, y: 700, heading: null }],
        pursuit: {},
        drive: { length: 18, width: 14, speed: 1100 },
      }),
    );
    expect(doc.start).toMatchObject({ x: 914.4, y: 304.8, heading: 90 });
    expect(doc.drive).toMatchObject({ length: 457.2, width: 355.6, speed: 1100 });
    expect(doc.waypoints[0]).toMatchObject({ x: 600, y: 700 });
    // Saved again it is a version 2 file, and is not converted twice.
    expect(load(serializePath(doc))).toEqual(doc);
  });

  it("refuses what it cannot read", () => {
    for (const text of [
      "{",
      '{"startPoint":{},"lines":[]}',
      '{"format":"kodi-path","waypoints":[]}',
      '{"format":"kodi-path","start":{"x":0,"y":0,"heading":0},"waypoints":[{"x":1}]}',
    ]) {
      expect(parsePath(text).ok).toBe(false);
    }
  });

  it("puts the extension on once", () => {
    expect(fileName("auto")).toBe("auto.kodi.json");
    expect(fileName("auto.kodi.json")).toBe("auto.kodi.json");
    expect(fileName("auto.json")).toBe("auto.kodi.json");
  });

  it("strips prototype-polluting keys from imported path files", () => {
    const text =
      '{"format":"kodi-path","version":2,"__proto__":{"polluted":true},"constructor":{"bad":1},"start":{"x":0,"y":0,"heading":0,"__proto__":{"x":1}},"waypoints":[{"x":10,"y":20,"prototype":{"y":2}}]}';
    const doc = load(text);
    expect(Object.prototype.hasOwnProperty.call(doc, "__proto__")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(doc, "constructor")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(doc.start, "__proto__")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(doc.waypoints[0], "prototype")).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("export", () => {
  const doc: PathDoc = {
    ...createDefaultPath(),
    start: { x: 1422, y: 203, heading: 90 },
    waypoints: [
      { x: 600, y: 600, heading: 90 },
      { x: 0.12345, y: 1200, heading: null },
    ],
  };

  it("writes the calls KodiPursuit has", async () => {
    await expect(exportJava(doc, true)).toMatchFileSnapshot("golden/export.java.txt");
  });

  it("writes numbers Java accepts, however large", () => {
    const code = exportJava(
      { ...doc, waypoints: [{ x: 1e305, y: 3_000_000_000, heading: -1e300 }] },
      false,
    );
    expect(code).toContain("goTo(1e+305, 3000000000.0, -1e+300)");
    expect(code).not.toContain("Infinity");
  });

  it("can leave the tuning values out", () => {
    const code = exportJava(doc, false);
    expect(code).not.toContain("KodiConfig");
    expect(code).toContain("bot.kodiPursuit.goTo(600, 600, 90)\n        .goTo(0.123, 1200)\n        .execute();");
  });

  it("preserves small non-zero values such as kalmanQ", () => {
    const code = exportJava({ ...doc, pursuit: { ...doc.pursuit, kalmanQ: 0.0004 } }, true);
    expect(code).toContain("KodiConfig.kalmanQ = 0.0004;");
  });
});
