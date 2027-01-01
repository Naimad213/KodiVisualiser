import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setConstantsJava } from "../src/live/changes";
import {
  MAX_EDITS,
  MAX_ROBOTS,
  currentValues,
  loadSaved,
  loadedAgain,
  prunePatched,
  setConstantsRan,
  loadSavedEdits,
  planReapply,
  storeSavedEdits,
  withConfirmed,
  withPatched,
  withRobotValues,
  withSeen,
  type SavedEdit,
} from "../src/live/savedEdits";
import type { ConfigField, ConfigGroup, WireValue } from "../src/protocol/messages";

const KEY = "kodi_saved_edits";
const ROBOT = "ws://192.168.43.1:8030";
const MOCK = "ws://localhost:8030";

let stored: Map<string, string>;
const storage = {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => void stored.set(key, value),
  removeItem: (key: string) => void stored.delete(key),
};

beforeEach(() => {
  stored = new Map();
  vi.stubGlobal("localStorage", storage);
});
afterEach(() => vi.unstubAllGlobals());

const edit = (name: string, more: Partial<SavedEdit> = {}): SavedEdit => ({
  id: `a.Drive/${name}`,
  groupId: "a.Drive",
  groupName: "Drive",
  path: name.split("/"),
  type: "double",
  first: 1,
  value: 2,
  savedAt: 1000,
  ...more,
});

const drive = (...fields: ConfigField[]): ConfigGroup => ({ id: "a.Drive", name: "Drive", fields });
const field = (name: string, more: Partial<ConfigField> = {}): ConfigField => ({
  id: `a.Drive/${name}`,
  path: name.split("/"),
  type: "double",
  value: 1,
  ...more,
});

describe("recording a confirmed edit", () => {
  const group = drive(field("kP"));
  const kP = group.fields[0];

  it("notes the field, the first value and the new one", () => {
    expect(withConfirmed([], group, kP, 1, 2, 5)).toEqual([edit("kP", { savedAt: 5 })]);
  });

  it("keeps the first value when the field is edited again", () => {
    const once = withConfirmed([], group, kP, 1, 2, 5);
    // After a page reload the app sees 2 as the first value; the entry knows better.
    expect(withConfirmed(once, group, kP, 2, 3, 6)).toEqual([edit("kP", { value: 3, savedAt: 6 })]);
  });

  it("drops the entry when the value is back to the first one", () => {
    const once = withConfirmed([], group, kP, 1, 2, 5);
    expect(withConfirmed(once, group, kP, 1, 1, 6)).toEqual([]);
    expect(withConfirmed([], group, kP, 1, 1, 6)).toEqual([]);
  });

  it("starts over when the field has another type now", () => {
    const old = [edit("kP", { type: "string", first: "x", value: "y" })];
    expect(withConfirmed(old, group, kP, 1, 2, 5)).toEqual([edit("kP", { savedAt: 5 })]);
  });

  it("keeps an enum's options and a first value of null", () => {
    const route = field("route", { type: "enum", options: ["LEFT", "RIGHT"], value: null });
    expect(withConfirmed([], drive(route), route, null, "LEFT", 5)).toEqual([
      edit("route", { type: "enum", options: ["LEFT", "RIGHT"], first: null, value: "LEFT", savedAt: 5 }),
    ]);
  });

  it("drops the oldest entry past the limit", () => {
    let edits: SavedEdit[] = [];
    for (let i = 0; i <= MAX_EDITS; i++) {
      const f = field(`v${i}`);
      edits = withConfirmed(edits, drive(f), f, 1, 2, i);
    }
    expect(edits).toHaveLength(MAX_EDITS);
    expect(edits[0].id).toBe("a.Drive/v1");
  });

  it("takes over a row of the robot's own, without its first value", () => {
    const own = edit("kP", { first: 0, value: 1, byRobot: true });
    expect(withConfirmed([own], group, kP, 1, 2, 5)).toEqual([edit("kP", { savedAt: 5 })]);
  });

  it("drops the robot's own rows before the user's past the limit", () => {
    const own = [0, 1].map((i) => edit(`r${i}`, { byRobot: true }));
    const user = Array.from({ length: MAX_EDITS - 1 }, (_, i) => edit(`v${i}`));
    const edits = withConfirmed([...user, ...own], group, kP, 1, 2, 5);
    expect(edits).toHaveLength(MAX_EDITS);
    expect(edits.some((e) => e.byRobot)).toBe(false);
    expect(edits[0].id).toBe("a.Drive/v0");

    storeSavedEdits(ROBOT, [...user, ...own]);
    const kept = loadSavedEdits(ROBOT);
    expect(kept.filter((e) => e.byRobot).map((e) => e.id)).toEqual(["a.Drive/r1"]);
    expect(kept).toHaveLength(MAX_EDITS);
  });
});

describe("the rows of the card", () => {
  const map = (values: Record<string, WireValue>) =>
    new Map(Object.entries(values).map(([name, value]) => [`a.Drive/${name}`, value]));
  const rows = (
    saved: SavedEdit[],
    fields: ConfigField[],
    initial: Record<string, WireValue>,
    values: Record<string, WireValue>,
    /** Fields the robot changed since it sent its list. */
    ...moved: string[]
  ) =>
    currentValues(
      saved, fields.length > 0 ? [drive(...fields)] : [], map(initial), map(values), new Set(moved.map((name) => `a.Drive/${name}`)),
    ).map((row) => [
      row.path.join("/"), row.first, row.value, row.byRobot ?? false,
    ]);

  it("holds the saved value of a user edit, whatever the robot has now", () => {
    const saved = [edit("kP")];
    for (const now of [0, 1, 2, 7]) {
      expect(rows(saved, [field("kP")], { kP: 1 }, { kP: now })).toEqual([["kP", 1, 2, false]]);
    }
    expect(rows(saved, [], {}, {})).toEqual([["kP", 1, 2, false]]);
  });

  it("holds the live value of what the robot changed itself", () => {
    expect(rows([], [field("kP"), field("kI")], { kP: 1, kI: 1 }, { kP: 1, kI: 3 })).toEqual([["kI", 1, 3, true]]);
    // The saved row knows the first value better than a page that was reloaded since.
    const saved = [edit("kP", { first: 0, byRobot: true })];
    expect(rows(saved, [field("kP")], { kP: 3 }, { kP: 3 })).toEqual([["kP", 0, 3, true]]);
  });

  it("holds the saved value when the live one is not known, or came back at the first with a new list", () => {
    const saved = [edit("kP", { first: 0, byRobot: true })];
    const want = [["kP", 0, 2, true]];
    expect(rows(saved, [], {}, {})).toEqual(want);
    expect(rows(saved, [field("kP")], {}, {})).toEqual(want);
    expect(rows(saved, [field("kP")], { kP: 0 }, { kP: 0 })).toEqual(want);
  });

  it("has no row once the robot itself went back to the first value", () => {
    const saved = [edit("kP", { first: 0, byRobot: true })];
    expect(rows(saved, [field("kP")], { kP: 0 }, { kP: 0 }, "kP")).toEqual([]);
    const text = { type: "string", value: null } as const;
    const name = edit("name", { type: "string", first: null, value: "y", byRobot: true });
    expect(rows([name], [field("name", text)], {}, { name: null }, "name")).toEqual([]);
    expect(rows([edit("kP")], [field("kP")], { kP: 1 }, { kP: 1 }, "kP")).toEqual([["kP", 1, 2, false]]);
  });

  it("has no row for null, unless that is where a saved row started", () => {
    const text = { type: "string", value: null } as const;
    expect(rows([], [field("name", text)], { name: "x" }, { name: null })).toEqual([]);
    const saved = (first: WireValue) => [edit("name", { type: "string", first, value: "y", byRobot: true })];
    expect(rows(saved("x"), [field("name", text)], {}, { name: null })).toEqual([]);
    expect(rows(saved(null), [field("name", text)], {}, { name: null })).toEqual([["name", null, "y", true]]);
  });

  it("drops a row of the robot's own when the field has another type now", () => {
    const saved = [edit("kP", { type: "string", first: "x", value: "y", byRobot: true })];
    expect(rows(saved, [field("kP")], { kP: 1 }, { kP: 1 })).toEqual([]);
    expect(rows(saved, [field("kP")], { kP: 1 }, { kP: 4 })).toEqual([["kP", 1, 4, true]]);
  });

  it("lists them as the Config tab does, then what the robot does not list, sorted", () => {
    const saved = [edit("z/10"), edit("z/2", { byRobot: true }), edit("kA"), edit("kP")];
    const fields = [field("kP"), field("kI"), field("kA")];
    const list = rows(saved, fields, { kP: 1, kI: 1, kA: 1 }, { kP: 1, kI: 5, kA: 1 });
    expect(list.map(([name]) => name)).toEqual(["kP", "kI", "kA", "z/2", "z/10"]);
  });

  it("takes a KodiConfig value of 0 for one that is not set, as after a restart", () => {
    const id = "x.KodiConfig/hV";
    const kodi: ConfigGroup = { id: "x.KodiConfig", name: "KodiConfig", fields: [{ id, path: ["hV"], type: "double", value: 0 }] };
    const now = (saved: SavedEdit[], first: number, value: number) =>
      currentValues(saved, [kodi], new Map([[id, first]]), new Map([[id, value]])).map((row) => row.value);
    // The app connected after setConstants() ran, then the robot restarted.
    expect(now([], 0.7, 0)).toEqual([]);
    const saved = edit("hV", { id, groupId: kodi.id, groupName: kodi.name, first: 0.7, value: 0.9, byRobot: true });
    expect(now([saved], 0.7, 0)).toEqual([0.9]);
    // A 0 the robot changed to is a value like any other.
    expect(currentValues([saved], [kodi], new Map(), new Map([[id, 0]]), new Set([id])).map((row) => row.value)).toEqual([0]);
    // The user may still set 0.
    expect(now([{ ...saved, value: 0, byRobot: undefined }], 0.7, 0)).toEqual([0]);
  });

  it("keeps the numbers in the Java when the robot restarts", () => {
    const id = "x.KodiConfig/toleranceR";
    const kodi: ConfigGroup = { id: "x.KodiConfig", name: "KodiConfig", fields: [{ id, path: ["toleranceR"], type: "double", value: 0 }] };
    const zero = new Map([[id, 0]]);
    const saved = withRobotValues([], [kodi], zero, new Map([[id, 3]]), 5);
    expect(setConstantsJava(currentValues(saved, [kodi], zero, zero), zero)).toContain("KodiConfig.applyTolerance(0, 3, 0, 0);");
  });
});

describe("the numbers seen", () => {
  const kodi = (...names: string[]): ConfigGroup => ({
    id: "x.KodiConfig",
    name: "KodiConfig",
    fields: names.map((name) => ({ id: `x.KodiConfig/${name}`, path: name.split("/"), type: "double", value: 0 })),
  });
  const values = (hV: WireValue) =>
    new Map<string, WireValue>([["x.KodiConfig/hV", hV], ["x.KodiConfig/timeoutSec", 10], ["a.Drive/hV", 9]]);

  it("holds the last number of each argument of the two calls once setConstants() has run", () => {
    const groups = [kodi("hV", "timeoutSec", "targetT"), drive(field("hV"))];
    const ran = new Set(["x.KodiConfig"]);
    const seen = withSeen({}, groups, values(0.7), ran);
    expect(seen).toEqual({ "x.KodiConfig/hV": 0.7 });
    for (const now of [null, "NaN", 0.7]) expect(withSeen(seen, groups, values(now), ran)).toBe(seen);
    expect(withSeen(seen, groups, values(0.8), ran)).toEqual({ "x.KodiConfig/hV": 0.8 });
    expect(withSeen(seen, groups, values(0), ran)).toEqual({ "x.KodiConfig/hV": 0 });
    for (const now of [0, 0.8]) expect(withSeen(seen, groups, values(now), new Set())).toBe(seen);
  });

  it("knows that setConstants() has run by two arguments that got a number", () => {
    const group = kodi("hV", "hA", "targetT", "timeoutSec");
    const at = (hV: number, hA: number, targetT: number, timeoutSec = 0) =>
      new Map(Object.entries({ hV, hA, targetT, timeoutSec }).map(([name, value]) => [`x.KodiConfig/${name}`, value]));
    const ran = (before: Map<string, number>, now: Map<string, number>, edits: SavedEdit[] = []) =>
      setConstantsRan(group, before, now, edits);
    expect(ran(at(0, 0, 0), at(0.7, 0, 1.5))).toBe(true);
    expect(ran(new Map(), at(0.7, 0, 1.5))).toBe(true);
    expect(ran(at(0, 0, 0), at(0.7, 0, 0, 10))).toBe(false);
    expect(ran(at(0.7, 0, 0), at(0.8, 0, 1.5))).toBe(false);
    // Two edits of the user's are not setConstants().
    const own = (name: string, value: number) =>
      edit(name, { id: `x.KodiConfig/${name}`, groupId: group.id, first: 0, value });
    expect(ran(new Map(), at(0.7, 0, 1.5), [own("hV", 0.7)])).toBe(false);
    expect(ran(new Map(), at(0.7, 0, 1.5), [own("hV", 0.9)])).toBe(true);
    expect(ran(new Map(), at(0.7, 0, 1.5), [{ ...own("hV", 0.7), byRobot: true }])).toBe(true);
    // Pre-Init browser patches do not count as setConstants(), even after edits are cleared or undone.
    expect(
      setConstantsRan(group, new Map(), at(0.7, 0, 1.5), [], {}, {
        "x.KodiConfig/hV": 0.7,
        "x.KodiConfig/targetT": 1.5,
      }),
    ).toBe(false);
    expect(
      setConstantsRan(group, new Map(), at(0.7, 1, 1.5), [], {}, {
        "x.KodiConfig/hV": 0.7,
      }),
    ).toBe(true);
    expect(setConstantsRan(drive(field("hV"), field("hA")), new Map(), new Map([["a.Drive/hV", 1], ["a.Drive/hA", 1]]), [])).toBe(false);
  });

  it("records and prunes pre-Init browser patches on KodiConfig call arguments", () => {
    const group = kodi("hV", "hA", "timeoutSec");
    const empty = new Set<string>();
    const ran = new Set(["x.KodiConfig"]);
    const one = withPatched({}, group, "x.KodiConfig/hV", 0.7, empty);
    expect(one).toEqual({ "x.KodiConfig/hV": 0.7 });
    // Ignores non-call arguments, values after setConstants() ran, and unchanged values.
    expect(withPatched(one, group, "x.KodiConfig/timeoutSec", 10, empty)).toBe(one);
    expect(withPatched(one, group, "x.KodiConfig/hA", 1, ran)).toBe(one);
    expect(withPatched(one, group, "x.KodiConfig/hV", 0.7, empty)).toBe(one);
    // Patching back to 0 removes the entry.
    expect(withPatched(one, group, "x.KodiConfig/hV", 0, empty)).toEqual({});
    const two = withPatched(one, group, "x.KodiConfig/hA", 1, empty);
    // Pruning clears entries that are 0 on the robot, or all call arguments once setConstants() ran.
    expect(prunePatched(two, [group], new Map([["x.KodiConfig/hV", 0.7], ["x.KodiConfig/hA", 1]]), empty)).toBe(two);
    expect(prunePatched(two, [group], new Map([["x.KodiConfig/hV", 0], ["x.KodiConfig/hA", 1]]), empty)).toEqual({
      "x.KodiConfig/hA": 1,
    });
    expect(prunePatched(two, [group], new Map([["x.KodiConfig/hV", 0.7], ["x.KodiConfig/hA", 1]]), ran)).toEqual({});
  });

  it("tells KodiConfig that was loaded again from a value set to 0", () => {
    const groups = [kodi("hV", "hA", "targetT")];
    const at = (hV: number, hA: number, targetT: number) =>
      new Map([["x.KodiConfig/hV", hV], ["x.KodiConfig/hA", hA], ["x.KodiConfig/targetT", targetT]]);
    expect(loadedAgain(groups, at(0.7, 1, 1.5), at(0, 0, 0))).toBe(true);
    expect(loadedAgain(groups, at(0.7, 1, 1.5), at(0, 0, 1.5))).toBe(false);
    expect(loadedAgain(groups, at(0, 1, 0), at(0, 0, 0))).toBe(false);
    expect(loadedAgain(groups, at(0, 0, 0), at(0, 0, 0))).toBe(false);
  });
});

describe("recording what the robot changed", () => {
  const fields = [drive(field("kP"), field("kI"))];
  const initial = new Map([["a.Drive/kP", 1], ["a.Drive/kI", 1]]);
  const record = (edits: SavedEdit[], kP: number, kI: number, at = 9) =>
    withRobotValues(edits, fields, initial, new Map([["a.Drive/kP", kP], ["a.Drive/kI", kI]]), at);

  it("never changes a user edit", () => {
    expect(record([edit("kP")], 5, 6)).toEqual([edit("kI", { value: 6, savedAt: 9, byRobot: true }), edit("kP")]);
  });

  it("gives back the same list when nothing differs", () => {
    const edits = record([edit("kP")], 5, 6);
    expect(record(edits, 7, 6, 10)).toBe(edits);
    expect(record(edits, 7, 1, 10)).toBe(edits);
    expect(record(edits, 7, 8, 10)).not.toBe(edits);
    const none: SavedEdit[] = [];
    expect(record(none, 1, 1)).toBe(none);
  });

  it("settles when there are more than can be stored", () => {
    const many = Array.from({ length: MAX_EDITS + 5 }, (_, i) => field(`v${i}`));
    const first = new Map(many.map((f) => [f.id, 1]));
    const now = new Map(many.map((f) => [f.id, 2]));
    const edits = withRobotValues([], [drive(...many)], first, now, 1);
    expect(edits).toHaveLength(MAX_EDITS);
    expect(withRobotValues(edits, [drive(...many)], first, now, 2)).toBe(edits);
  });
});

describe("storage", () => {
  it("keeps each robot address apart", () => {
    expect(storeSavedEdits(ROBOT, [edit("kP")])).toBe(true);
    expect(storeSavedEdits(MOCK, [edit("kI")])).toBe(true);
    expect(loadSavedEdits(ROBOT)).toEqual([edit("kP")]);
    expect(loadSavedEdits(MOCK)).toEqual([edit("kI")]);
    expect(loadSavedEdits("ws://other:8030")).toEqual([]);
    storeSavedEdits(ROBOT, []);
    expect(loadSavedEdits(ROBOT)).toEqual([]);
    expect(loadSavedEdits(MOCK)).toEqual([edit("kI")]);
  });

  it("carries a version number", () => {
    storeSavedEdits(ROBOT, [edit("kP")]);
    const raw = JSON.parse(stored.get(KEY)!);
    expect(raw).toEqual({ version: 1, robots: [{ address: ROBOT, edits: [edit("kP")] }] });
    stored.set(KEY, JSON.stringify({ ...raw, version: 2 }));
    expect(loadSavedEdits(ROBOT)).toEqual([]);
  });

  it("loads entries from before the byRobot mark, and checks the mark", () => {
    const own = edit("kD", { byRobot: true });
    const entries = [edit("kP"), { ...edit("kI"), byRobot: "yes" }, { ...edit("kI"), byRobot: false }, own];
    stored.set(KEY, JSON.stringify({ version: 1, robots: [{ address: ROBOT, edits: entries }] }));
    const loaded = loadSavedEdits(ROBOT);
    expect(loaded).toHaveLength(2);
    expect(loaded).toEqual(expect.arrayContaining([edit("kP"), own]));
  });

  it("keeps the numbers seen next to the edits, also without any, and checks them", () => {
    const seen = { "x.KodiConfig/hV": 0.7 };
    const patched = { "x.KodiConfig/hA": 1.2 };
    storeSavedEdits(ROBOT, [edit("kP")], seen);
    expect(loadSaved(ROBOT)).toEqual({ edits: [edit("kP")], seen, patched: {} });
    storeSavedEdits(ROBOT, []);
    expect(loadSaved(ROBOT)).toEqual({ edits: [], seen, patched: {} });
    storeSavedEdits(ROBOT, [], {}, patched);
    expect(loadSaved(ROBOT)).toEqual({ edits: [], seen: {}, patched });
    expect(loadSaved(MOCK)).toEqual({ edits: [], seen: {}, patched: {} });
    const robots = [
      {
        address: ROBOT,
        edits: [edit("kP")],
        seen: { a: 1, b: "2", c: 0, d: null },
        patched: { a: 1.5, b: "2", c: 0, d: null },
      },
      { address: MOCK, edits: [edit("kP")], seen: [3], patched: [4] },
    ];
    stored.set(KEY, JSON.stringify({ version: 1, robots }));
    expect(loadSaved(ROBOT)).toEqual({ edits: [edit("kP")], seen: { a: 1, c: 0 }, patched: { a: 1.5 } });
    expect(loadSaved(MOCK)).toEqual({ edits: [edit("kP")], seen: {}, patched: {} });
  });

  it("drops the robot that was saved to longest ago", () => {
    for (let i = 0; i < MAX_ROBOTS; i++) storeSavedEdits(`ws://r${i}:1`, [edit("kP")]);
    storeSavedEdits("ws://r0:1", [edit("kI")]);
    storeSavedEdits("ws://new:1", [edit("kP")]);
    expect(loadSavedEdits("ws://r1:1")).toEqual([]);
    expect(loadSavedEdits("ws://r0:1")).toEqual([edit("kI")]);
    expect(loadSavedEdits("ws://new:1")).toEqual([edit("kP")]);
  });

  it("drops a robot without edits of the user before one with them", () => {
    storeSavedEdits("ws://old:1", [edit("kP")]);
    for (let i = 1; i < MAX_ROBOTS; i++) storeSavedEdits(`ws://r${i}:1`, [edit("kP", { byRobot: true })]);
    storeSavedEdits("ws://new:1", [], { "x.KodiConfig/hV": 1 });
    expect(loadSavedEdits("ws://old:1")).toEqual([edit("kP")]);
    expect(loadSavedEdits("ws://r1:1")).toEqual([]);
    expect(loadSavedEdits("ws://r2:1")).toHaveLength(1);
    expect(loadSaved("ws://new:1").seen).toEqual({ "x.KodiConfig/hV": 1 });
  });

  it("reads corrupt data as nothing saved", () => {
    for (const text of ["", "{", "null", "[]", "7", '{"version":1}', '{"version":1,"robots":{}}', '{"version":1,"robots":[null,{"address":3}]}']) {
      stored.set(KEY, text);
      expect(loadSavedEdits(ROBOT)).toEqual([]);
      expect(storeSavedEdits(ROBOT, [edit("kP")])).toBe(true);
      expect(loadSavedEdits(ROBOT)).toEqual([edit("kP")]);
    }
  });

  it("skips entries that are not valid and keeps the rest", () => {
    const bad = [
      null,
      { ...edit("a"), id: 3 },
      { ...edit("a"), path: "a" },
      { ...edit("a"), path: [1] },
      { ...edit("a"), type: "toString" },
      { ...edit("a"), value: null },
      { ...edit("a"), value: "text" },
      { ...edit("a"), first: {} },
      { ...edit("a"), savedAt: "now" },
      { ...edit("a"), groupName: undefined },
      { ...edit("a"), beforeInit: 1 },
      { ...edit("a"), robots: { first: 1 } },
      { ...edit("a"), robots: 7 },
      { ...edit("a"), type: "enum", options: "LEFT", first: "LEFT", value: "LEFT" },
    ];
    stored.set(KEY, JSON.stringify({ version: 1, robots: [{ address: ROBOT, edits: [...bad, edit("kP")] }] }));
    expect(loadSavedEdits(ROBOT)).toEqual([edit("kP")]);
  });

  it("keeps an enum whose first option is gone from the robot since", () => {
    const route = edit("route", { type: "enum", options: ["MIDDLE", "RIGHT"], first: "LEFT", value: "RIGHT" });
    storeSavedEdits(ROBOT, [route]);
    expect(loadSavedEdits(ROBOT)).toEqual([route]);
  });

  it("never throws when storage is full, blocked or missing", () => {
    vi.stubGlobal("localStorage", {
      ...storage,
      setItem: () => {
        throw new Error("full");
      },
    });
    expect(storeSavedEdits(ROBOT, [edit("kP")])).toBe(false);

    const blocked = () => {
      throw new Error("blocked");
    };
    vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked, removeItem: blocked });
    expect(loadSavedEdits(ROBOT)).toEqual([]);
    expect(storeSavedEdits(ROBOT, [edit("kP")])).toBe(false);

    vi.stubGlobal("localStorage", undefined);
    expect(loadSavedEdits(ROBOT)).toEqual([]);
    expect(storeSavedEdits(ROBOT, [edit("kP")])).toBe(false);
  });
});

describe("planReapply", () => {
  const plan = (saved: SavedEdit[], ...fields: ConfigField[]) => {
    const values = new Map<string, WireValue>(fields.map((f) => [f.id, f.value]));
    const { send, already, missing } = planReapply(saved, [drive(...fields)], values);
    return [send.map(({ edit }) => edit), already, missing].map((list) => list.map((e) => e.path.join("/")));
  };

  it("lists the name, the robot's value now and the saved value of what it would send", () => {
    const text = { type: "string", first: "x", value: "" } as const;
    const saved = [edit("pid/kP"), edit("positions/2", { value: "NaN" }), edit("label", text), edit("old"), edit("kI")];
    const fields = [
      field("pid/kP"),
      field("positions/2"),
      field("label", { type: "string", value: null }),
      field("kI", { value: 2 }),
    ];
    const values = new Map<string, WireValue>([
      ["a.Drive/pid/kP", 0.5],
      ["a.Drive/positions/2", 4],
      ["a.Drive/label", "2"],
      ["a.Drive/kI", 2],
    ]);
    const { send } = planReapply(saved, [drive(...fields)], values);
    expect(send).toEqual([
      { edit: saved[0], name: "Drive.pid.kP", now: "0.5", saved: "2" },
      { edit: saved[1], name: "Drive.positions[2]", now: "4", saved: "NaN" },
      // Quotes keep an empty text visible, and tell "2" from 2.
      { edit: saved[2], name: "Drive.label", now: '"2"', saved: '""' },
    ]);
    const label = planReapply([saved[2]], [drive(fields[2])], new Map([["a.Drive/label", null]]));
    expect(label.send[0].now).toBe("null");
  });

  it("sends what differs and tells apart what is there and what is gone", () => {
    expect(
      plan([edit("kP"), edit("kI"), edit("kD")], field("kP"), field("kI", { value: 2 })),
    ).toEqual([["kP"], ["kI"], ["kD"]]);
  });

  it("leaves out what the robot changed itself", () => {
    const own = (name: string) => edit(name, { byRobot: true });
    expect(plan([own("kP"), own("kI"), own("gone")], field("kP"), field("kI", { value: 2 }))).toEqual([[], [], []]);
  });

  it("offers a user edit that the OpMode's init overwrote", () => {
    const fields = [drive(field("kP"))];
    const values = new Map([["a.Drive/kP", 0.5]]);
    expect(currentValues([edit("kP")], fields, values, values)).toEqual([edit("kP")]);
    expect(planReapply([edit("kP")], fields, values).send).toMatchObject([{ now: "0.5", saved: "2" }]);
  });

  it("goes by the current values, not those the schema came with", () => {
    const result = planReapply([edit("kP")], [drive(field("kP"))], new Map([["a.Drive/kP", 2]]));
    expect(result.already).toHaveLength(1);
    expect(result.send).toEqual([]);
  });

  it("never sends to a field of another type", () => {
    expect(plan([edit("kP")], field("kP", { type: "float" }))).toEqual([[], [], ["kP"]]);
  });

  it("sends an enum only while the option still exists", () => {
    const saved = edit("route", { type: "enum", options: ["LEFT", "RIGHT"], first: "LEFT", value: "RIGHT" });
    const now = (options: string[]) => field("route", { type: "enum", options, value: "LEFT" });
    expect(plan([saved], now(["LEFT", "RIGHT"]))).toEqual([["route"], [], []]);
    expect(plan([saved], now(["LEFT", "MIDDLE"]))).toEqual([[], [], ["route"]]);
  });

  it("does not send a number the field can no longer hold", () => {
    const saved = edit("gear", { type: "int", first: 1, value: 300 });
    expect(plan([saved], field("gear", { type: "int", min: -128, max: 127 }))).toEqual([[], [], ["gear"]]);
  });

  it("has nothing to send without config groups", () => {
    expect(planReapply([edit("kP")], [], new Map())).toEqual({ send: [], already: [], missing: [edit("kP")] });
  });
});
