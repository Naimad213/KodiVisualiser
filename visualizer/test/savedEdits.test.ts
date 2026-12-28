import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { javaLines } from "../src/live/changes";
import {
  MAX_EDITS,
  MAX_ROBOTS,
  loadSavedEdits,
  planReapply,
  savedChanges,
  storeSavedEdits,
  withConfirmed,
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

  it("drops the robot that was saved to longest ago", () => {
    for (let i = 0; i < MAX_ROBOTS; i++) storeSavedEdits(`ws://r${i}:1`, [edit("kP")]);
    storeSavedEdits("ws://r0:1", [edit("kI")]);
    storeSavedEdits("ws://new:1", [edit("kP")]);
    expect(loadSavedEdits("ws://r1:1")).toEqual([]);
    expect(loadSavedEdits("ws://r0:1")).toEqual([edit("kI")]);
    expect(loadSavedEdits("ws://new:1")).toEqual([edit("kP")]);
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

describe("Java for saved edits", () => {
  it("writes the same lines as the live changes, class by class", () => {
    const saved = [
      edit("positions/10", { type: "int", value: 7 }),
      { ...edit("up", { type: "boolean", first: false, value: true }), id: "b.Arm/up", groupId: "b.Arm", groupName: "Arm" },
      edit("positions/2", { type: "int", value: 9 }),
      edit("kP", { value: 0.25 }),
    ];
    expect(javaLines(savedChanges(saved))).toBe(
      "Drive.kP = 0.25;\nDrive.positions[2] = 9;\nDrive.positions[10] = 7;\nArm.up = true;",
    );
  });
});
