import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectsOnLoad, defaultAddress, isServedFromRobot, socketUrl } from "../src/live/address";
import { RobotConnection, type Socket } from "../src/live/connection.svelte";
import { loadSaved, loadSavedEdits, planReapply, storeSavedEdits, type SavedEdit } from "../src/live/savedEdits";
import type { ServerMessage } from "../src/protocol/messages";
import { Recorder } from "../src/tuning/recorder.svelte";

class FakeSocket implements Socket {
  sent: Array<Record<string, unknown>> = [];
  closed = false;
  bufferedAmount = 0;
  onopen: Socket["onopen"] = null;
  onmessage: Socket["onmessage"] = null;
  onclose: Socket["onclose"] = null;
  onerror: Socket["onerror"] = null;
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.closed = true;
  }
  open() {
    this.onopen?.({});
  }
  say(message: ServerMessage) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
  drop() {
    this.onclose?.({});
  }
}

let sockets: FakeSocket[];
let link: RobotConnection;
let clock: number;

const socket = () => sockets.at(-1)!;
const tick = (ms: number) => {
  clock += ms;
  vi.advanceTimersByTime(ms);
};

const schema = (revision: number, kP = 1): ServerMessage => ({
  type: "configSchema",
  revision,
  groups: [
    {
      id: "a.Drive",
      name: "Drive",
      fields: [{ id: "a.Drive/kP", path: ["kP"], type: "double", value: kP }],
    },
  ],
});

function goLive(revision = 1, kP = 1) {
  socket().open();
  socket().say({ type: "hello", protocol: 1, server: "test", version: "1" });
  socket().say(schema(revision, kP));
}

const newLink = () =>
  new RobotConnection(
    () => {
      const next = new FakeSocket();
      sockets.push(next);
      return next;
    },
    () => clock,
  );

beforeEach(() => {
  vi.useFakeTimers();
  sockets = [];
  clock = 0;
  link = newLink();
  link.connect("ws://robot:8030");
});

afterEach(() => link.disconnect());

describe("connection", () => {
  it("says hello, then reports live and measures latency", () => {
    expect(link.state).toBe("connecting");
    goLive();
    expect(socket().sent[0]).toEqual({ type: "hello", protocol: 1 });
    expect(link.state).toBe("live");
    const ping = socket().sent.at(-1)!;
    clock += 23;
    socket().say({ type: "pong", t: ping.t as number });
    expect(link.latencyMs).toBe(23);
  });

  it("retries with growing delays, capped at five seconds", () => {
    for (const delay of [500, 1000, 2000, 4000, 5000, 5000]) {
      const count = sockets.length;
      socket().drop();
      expect(link.state).toBe("waiting");
      tick(delay - 1);
      expect(sockets).toHaveLength(count);
      tick(1);
      expect(sockets).toHaveLength(count + 1);
    }
  });

  it("stays connected when a hidden tab slows its timers to once a minute", () => {
    goLive();
    const answer = () => socket().say({ type: "pong", t: clock });
    answer();
    // Time passes with no timer running, as when the browser throttles them.
    clock += 60_000;
    vi.advanceTimersByTime(1000);
    expect(link.state).toBe("live");
    answer();
    clock += 60_000;
    vi.advanceTimersByTime(1000);
    expect(link.state).toBe("live");
    expect(sockets).toHaveLength(1);
  });

  it("gives up on a link that has gone quiet", () => {
    goLive();
    socket().say({ type: "pong", t: clock });
    // One second at a time, so the clock and the timers agree.
    for (let second = 0; second < 7; second++) tick(1000);
    expect(sockets[0].closed).toBe(true);
    expect(link.state).not.toBe("live");
  });

  it("stops after a protocol mismatch", () => {
    socket().open();
    socket().say({ type: "error", code: "protocol_mismatch", message: "no" });
    expect(link.state).toBe("mismatch");
    tick(10_000);
    expect(sockets).toHaveLength(1);
  });

  it("shows a value as saved only when the robot confirms it", () => {
    goLive();
    expect(link.patch("a.Drive/kP", 2)).toBe(true);
    const request = socket().sent.at(-1)!;
    expect(request).toMatchObject({ type: "patchConfig", revision: 1, value: 2 });
    expect(link.values.get("a.Drive/kP")).toBe(1);
    expect(link.statuses.get("a.Drive/kP")).toMatchObject({ kind: "pending" });

    socket().say({ type: "patchResult", requestId: request.requestId as number, id: "a.Drive/kP", ok: true, value: 2 });
    expect(link.values.get("a.Drive/kP")).toBe(2);
    expect(link.statuses.get("a.Drive/kP")).toEqual({ kind: "saved" });
  });

  it("keeps the old value and says why when the robot refuses", () => {
    goLive();
    link.patch("a.Drive/kP", 2);
    const id = socket().sent.at(-1)!.requestId as number;
    socket().say({ type: "patchResult", requestId: id, id: "a.Drive/kP", ok: false, error: { code: "out_of_range", message: "Too big." } });
    expect(link.values.get("a.Drive/kP")).toBe(1);
    expect(link.statuses.get("a.Drive/kP")).toEqual({ kind: "error", message: "Too big." });
  });

  it("waits for the newest of two edits to the same field", () => {
    goLive();
    link.patch("a.Drive/kP", 2);
    const first = socket().sent.at(-1)!.requestId as number;
    link.patch("a.Drive/kP", 3);
    socket().say({ type: "patchResult", requestId: first, id: "a.Drive/kP", ok: true, value: 2 });
    expect(link.statuses.get("a.Drive/kP")).toMatchObject({ kind: "pending" });
  });

  it("never resends an edit after reconnecting", () => {
    goLive();
    link.patch("a.Drive/kP", 2);
    socket().drop();
    expect(link.statuses.get("a.Drive/kP")).toMatchObject({ kind: "error" });
    expect(link.patch("a.Drive/kP", 5)).toBe(false);
    tick(500);
    goLive(4);
    expect(link.revision).toBe(4);
    expect(link.statuses.size).toBe(0);
    expect(socket().sent.map((m) => m.type)).not.toContain("patchConfig");
  });

  it("ignores values from another revision", () => {
    goLive(3);
    socket().say({ type: "configValues", revision: 2, values: [{ id: "a.Drive/kP", value: 9 }] });
    expect(link.values.get("a.Drive/kP")).toBe(1);
    socket().say({ type: "configValues", revision: 3, values: [{ id: "a.Drive/kP", value: 9 }] });
    expect(link.values.get("a.Drive/kP")).toBe(9);
  });

  it("builds a trail only while the robot moves", () => {
    goLive();
    const at = (x: number, seq: number): ServerMessage => ({ type: "telemetry", seq, timeMs: seq, pose: { x, y: 0, heading: 0 }, entries: [] });
    socket().say(at(0, 1));
    socket().say(at(5, 2));
    socket().say(at(50, 3));
    expect(link.trail).toEqual([[0, 0], [50, 0]]);
    expect(link.pose?.x).toBe(50);
    socket().say(at(1500, 4));
    expect(link.trail).toEqual([[0, 0], [50, 0], null, [1500, 0]]);
    link.clearTrail();
    expect(link.trail).toEqual([]);
  });

  it("notes which telemetry carried a pose", () => {
    goLive();
    socket().say({ type: "telemetry", seq: 1, timeMs: 10, pose: { x: 5, y: 0, heading: 0 }, entries: [] });
    socket().say({ type: "telemetry", seq: 2, timeMs: 20, entries: [] });
    expect([link.seq, link.poseSeq, link.timeMs, link.pose?.x]).toEqual([2, 1, 20, 5]);
  });
});

describe("OpMode control", () => {
  const modes = (status: "INIT" | "RUNNING" | "STOPPED", name: string | null): ServerMessage => ({
    type: "opModes",
    opModes: [{ name: "Drive", group: "Kodi", flavor: "TELEOP" }],
    active: { name, status },
  });

  it("knows nothing until the robot sends its OpModes", () => {
    goLive();
    expect(link.hasOpModes).toBe(false);
    expect(link.runOpMode("stop")).toBe(true);
    socket().say({ type: "opModeResult", requestId: 1, ok: true });
    socket().say(modes("STOPPED", null));
    expect(link.hasOpModes).toBe(true);
    expect(link.opModes.map((o) => o.name)).toEqual(["Drive"]);
  });

  it("sends a command, waits for the answer and shows why one was refused", () => {
    goLive();
    expect(link.runOpMode("init", "Drive")).toBe(true);
    const sent = socket().sent.at(-1)!;
    expect(sent).toMatchObject({ type: "opMode", action: "init", name: "Drive" });
    expect(link.opModeBusy).toBe(true);
    // One command at a time.
    expect(link.runOpMode("start")).toBe(false);

    socket().say({
      type: "opModeResult",
      requestId: sent.requestId as number,
      ok: false,
      error: { code: "bad_state", message: "Stop the running OpMode first." },
    });
    expect(link.opModeBusy).toBe(false);
    expect(link.opModeProblem).toBe("Stop the running OpMode first.");
    expect(link.runOpMode("start")).toBe(true);
    expect(link.opModeProblem).toBeNull();
  });

  it("stops waiting when no answer comes, and when the connection drops", () => {
    goLive();
    link.runOpMode("stop");
    tick(10_001);
    expect(link.opModeBusy).toBe(false);
    link.runOpMode("stop");
    expect(link.opModeBusy).toBe(true);
    socket().drop();
    expect(link.opModeBusy).toBe(false);
    expect(link.runOpMode("stop")).toBe(false);
  });

  it("forgets the old robot's OpModes on a new hello", () => {
    goLive();
    socket().say(modes("RUNNING", "Drive"));
    expect(link.opMode).toEqual({ name: "Drive", status: "RUNNING" });
    link.disconnect();
    link.connect("ws://other:8030");
    goLive();
    expect(link.hasOpModes).toBe(false);
    expect(link.opMode).toEqual({ name: null, status: "STOPPED" });
  });

  it("remembers what each value was when first seen", () => {
    goLive();
    expect(link.initial.get("a.Drive/kP")).toBe(1);
    socket().say({ type: "configValues", revision: 1, values: [{ id: "a.Drive/kP", value: 9 }] });
    expect(link.values.get("a.Drive/kP")).toBe(9);
    expect(link.initial.get("a.Drive/kP")).toBe(1);
  });

  it("preserves the initial baseline across a brief reconnect", () => {
    goLive(1);
    expect(link.initial.get("a.Drive/kP")).toBe(1);
    socket().drop();
    tick(500);
    socket().open();
    socket().say({ type: "hello", protocol: 1, server: "test", version: "1" });
    socket().say({
      type: "configSchema",
      revision: 1,
      groups: [
        {
          id: "a.Drive",
          name: "Drive",
          fields: [{ id: "a.Drive/kP", path: ["kP"], type: "double", value: 9 }],
        },
      ],
    });
    expect(link.initial.get("a.Drive/kP")).toBe(1);
    expect(link.values.get("a.Drive/kP")).toBe(9);
  });

  it("allows stop even while another OpMode command is waiting", () => {
    goLive();
    expect(link.runOpMode("init", "Drive")).toBe(true);
    expect(link.opModeBusy).toBe(true);
    expect(link.runOpMode("start")).toBe(false);
    expect(link.runOpMode("stop")).toBe(true);
    const last = socket().sent.at(-1)!;
    expect(last).toMatchObject({ type: "opMode", action: "stop" });
  });
});

describe("OpMode commands that take a while", () => {
  type Status = "INIT" | "RUNNING" | "STOPPED";
  const now = (status: Status, name: string | null = status === "STOPPED" ? null : "Drive") =>
    socket().say({ type: "opModes", opModes: [{ name: "Drive", group: "", flavor: "TELEOP" }], active: { name, status } });
  const answer = (ok = true) => {
    const requestId = socket().sent.filter((m) => m.type === "opMode").at(-1)!.requestId as number;
    socket().say(ok
      ? { type: "opModeResult", requestId, ok }
      : { type: "opModeResult", requestId, ok, error: { code: "bad_state", message: "No." } });
  };
  const ask = { init: () => link.runOpMode("init", "Drive"), start: () => link.runOpMode("start"), stop: () => link.runOpMode("stop") };

  it.each<[keyof typeof ask, Status, Status]>([
    ["init", "STOPPED", "INIT"],
    ["init", "STOPPED", "RUNNING"],
    ["start", "INIT", "RUNNING"],
    ["stop", "RUNNING", "STOPPED"],
  ])("waits after %s from %s until the robot is at %s, in either order", (action, from, to) => {
    goLive();
    now(from);
    ask[action]();
    answer();
    expect(link.opModeBusy).toBe(true);
    now(from);
    expect(link.opModeBusy).toBe(true);
    now(to);
    expect(link.opModeBusy).toBe(false);

    now(from);
    ask[action]();
    now(to);
    expect(link.opModeBusy).toBe(true);
    // It may have gone on since.
    if (action === "start") now("STOPPED");
    answer();
    expect(link.opModeBusy).toBe(false);
    expect(link.opModeProblem).toBeNull();
  });

  it("gives up after the same 10 s, and at once when an OpMode ends instead of starting", () => {
    goLive();
    ask.init();
    tick(500);
    answer();
    socket().say({ type: "pong", t: clock });
    for (let s = 0; s < 9; s++) {
      tick(1000);
      socket().say({ type: "pong", t: clock });
    }
    expect(link.opModeBusy).toBe(true);
    tick(600);
    expect(link.opModeBusy).toBe(false);

    now("INIT");
    ask.start();
    answer();
    now("STOPPED");
    expect(link.opModeBusy).toBe(false);
    expect(link.opModeStoppedItself).toBe(true);
  });

  it("can stop while an init or a start is waiting", () => {
    goLive();
    now("STOPPED");
    ask.init();
    answer();
    now("INIT");
    ask.start();
    answer();
    expect(link.opModeBusy).toBe(true);
    expect(ask.stop()).toBe(true);
    now("RUNNING");
    expect(link.opModeBusy).toBe(true);
    answer();
    now("STOPPED");
    expect(link.opModeBusy).toBe(false);
    expect(link.opModeStoppedItself).toBe(false);
  });

  it("knows an OpMode that stopped by itself from one the app stopped", () => {
    goLive();
    now("STOPPED");
    expect(link.opModeStoppedItself).toBe(false);
    for (const status of ["INIT", "RUNNING"] as const) {
      now(status);
      now("STOPPED");
      expect(link.opModeStoppedItself).toBe(true);
      now("STOPPED");
      expect(link.opModeStoppedItself).toBe(true);
      ask.init();
      expect(link.opModeStoppedItself).toBe(false);
      now("INIT");
      answer();
      ask.stop();
      answer();
      now("STOPPED");
      expect(link.opModeStoppedItself).toBe(false);
    }
  });

  it("counts a refused stop, and one from long ago, as not asked", () => {
    goLive();
    now("RUNNING");
    ask.stop();
    answer(false);
    now("STOPPED");
    expect(link.opModeStoppedItself).toBe(true);

    ask.stop();
    answer();
    for (let s = 0; s < 11; s++) {
      tick(1000);
      socket().say({ type: "pong", t: clock });
    }
    now("INIT");
    now("STOPPED");
    expect(link.opModeStoppedItself).toBe(true);
    socket().drop();
    expect(link.opModeStoppedItself).toBe(false);
  });
});

describe("messages that cannot be read", () => {
  let warn: ReturnType<typeof vi.spyOn>;
  const say = (text: string) => socket().onmessage?.({ data: text });
  const bad = (name: unknown) => JSON.stringify({
    type: "opModes", opModes: [{ name: "a", group: "", flavor: "TELEOP" }, { name, group: "", flavor: "TELEOP" }],
    active: { name: null, status: "STOPPED" },
  });
  const TEXT = "The app could not read a message from the robot (opModes): opModes[1].name must be a string";
  beforeEach(() => void (warn = vi.spyOn(console, "warn").mockImplementation(() => {})));
  afterEach(() => void warn.mockRestore());

  it("says so once, and again after a reconnect", () => {
    goLive();
    say(bad(3));
    say(bad(null));
    expect(link.problem).toBe(TEXT);
    expect(warn.mock.calls).toEqual([[TEXT]]);
    socket().drop();
    tick(500);
    goLive();
    expect(link.problem).toBeNull();
    say(bad(3));
    expect(link.problem).toBe(TEXT);
  });

  it("does not repeat for every telemetry frame", () => {
    goLive();
    for (let i = 0; i < 20; i++) {
      const entries = [...Array(i).fill({ key: "a", value: "1" }), { key: "a", value: i }];
      say(JSON.stringify({ type: "telemetry", seq: i, timeMs: i, entries }));
      say(`nope ${i}`);
    }
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls[1]).toEqual(["The app could not read a message from the robot: it is not valid JSON"]);
  });

  it("does not hide a problem that matters more", () => {
    goLive();
    socket().say({ type: "error", code: "bad_message", message: "Important." });
    say(bad(3));
    expect(link.problem).toBe("Important.");
    expect(warn).toHaveBeenCalledTimes(1);
    say("nope");
    socket().say({ type: "error", code: "bad_message", message: "Newer." });
    expect(link.problem).toBe("Newer.");
  });

  it("notices when the OpModes do not come", () => {
    const list: ServerMessage = { type: "opModes", opModes: [], active: { name: null, status: "STOPPED" } };
    goLive();
    tick(2900);
    expect(link.opModesLate).toBe(false);
    tick(100);
    expect(link.opModesLate).toBe(true);
    socket().say(list);
    expect(link.opModesLate).toBe(false);
    tick(1000);
    expect(link.opModesLate).toBe(false);

    socket().drop();
    tick(500);
    goLive();
    tick(3000);
    expect(link.opModesLate).toBe(true);
    socket().drop();
    expect(link.opModesLate).toBe(false);
    tick(500);
    goLive();
    tick(1000);
    link.disconnect();
    tick(5000);
    expect(link.opModesLate).toBe(false);
  });
});

describe("the gamepad's link", () => {
  const still = { lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0, buttons: 0 };
  const moving = { ...still, ly: -1 };
  const hello = (features?: string[]): ServerMessage => ({
    type: "hello", protocol: 1, server: "test", version: "1", features,
  });
  const types = () => socket().sent.map((m) => m.type);

  it("keeps what the robot can do, until another hello", () => {
    expect(link.features).toEqual([]);
    socket().open();
    socket().say(hello(["gamepad"]));
    expect(link.features).toEqual(["gamepad"]);
    socket().say(hello());
    expect(link.features).toEqual([]);
  });

  it("sends only while live, and only to a robot that takes it", () => {
    socket().open();
    expect(link.sendGamepad(1, moving)).toBe(false);
    link.releaseGamepad(1);
    socket().say(hello());
    expect(link.sendGamepad(1, moving)).toBe(false);
    link.releaseGamepad(1);
    expect(types()).toEqual(["hello", "ping"]);
    socket().say(hello(["gamepad"]));
    clock = 1234.5;
    expect(link.sendGamepad(2, moving)).toBe(true);
    expect(socket().sent.at(-1)).toEqual({ type: "gamepad", id: 2, t: 1234.5, ...moving });
    link.releaseGamepad(2);
    expect(socket().sent.at(-1)).toEqual({ type: "gamepadRelease", id: 2 });
    const old = socket();
    const sent = old.sent.length;
    old.drop();
    expect(link.sendGamepad(1, moving)).toBe(false);
    link.releaseGamepad(1);
    expect(old.sent).toHaveLength(sent);
  });

  it("skips a frame while others are waiting, but never a zero or a release", () => {
    socket().open();
    socket().say(hello(["gamepad"]));
    socket().bufferedAmount = 500;
    expect(link.sendGamepad(1, moving)).toBe(true);
    socket().bufferedAmount = 10_000;
    expect(link.sendGamepad(1, moving)).toBe(false);
    expect(link.sendGamepad(1, still)).toBe(true);
    link.releaseGamepad(1);
    expect(types().slice(-3)).toEqual(["gamepad", "gamepad", "gamepadRelease"]);
  });

  it("hands the answers to probes to the gamepad and keeps them out of the shown latency", () => {
    const answered: number[] = [];
    link.gamepadListener = {
      status() {}, opModeMoved() {}, linkEnded() {}, answered: (t) => answered.push(t),
    };
    link.probe(1);
    expect(socket().sent).toEqual([]);
    socket().open();
    socket().say(hello(["gamepad"]));
    const ping = socket().sent.at(-1)!;
    clock = 10;
    link.probe(10);
    expect(socket().sent.at(-1)).toEqual({ type: "ping", t: 10 });
    clock = 40;
    socket().say({ type: "pong", t: ping.t as number });
    expect(link.latencyMs).toBe(40);
    expect(answered).toEqual([]);
    clock = 400;
    socket().say({ type: "pong", t: 10 });
    expect(link.latencyMs).toBe(40);
    expect(answered).toEqual([10]);
  });

  it("still gives up on a silent robot while gamepad frames and probes go out", () => {
    socket().open();
    socket().say(hello(["gamepad"]));
    for (let i = 0; i < 7; i++) {
      link.sendGamepad(1, moving);
      link.probe(clock);
      tick(1000);
    }
    expect(link.state).not.toBe("live");
  });
});

describe("saved edits", () => {
  const ROBOT = "ws://robot:8030";
  const OTHER = "ws://localhost:8030";
  const kI: SavedEdit = {
    id: "a.Drive/kI",
    groupId: "a.Drive",
    groupName: "Drive",
    path: ["kI"],
    type: "double",
    first: 1,
    value: 2,
    savedAt: 1,
  };

  let stored: Map<string, string>;
  beforeEach(() => {
    stored = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  /** Edit kP and let the robot confirm it. */
  function confirm(value: number, returned = value) {
    link.patch("a.Drive/kP", value);
    const requestId = socket().sent.at(-1)!.requestId as number;
    socket().say({ type: "patchResult", requestId, id: "a.Drive/kP", ok: true, value: returned });
  }
  const seen = () => link.savedEdits.map((e) => [e.id, e.first, e.value]);
  /** The robot's own code sets kP. */
  const robotSets = (value: number, revision = 1) =>
    socket().say({ type: "configValues", revision, values: [{ id: "a.Drive/kP", value }] });
  const rows = () => link.currentValues.map((e) => [e.path.join("."), e.first, e.value, e.byRobot ?? false]);
  const patches = () => socket().sent.filter((m) => m.type === "patchConfig").map((m) => [m.id, m.value]);
  /** Answer the patch sent `back` patches before the last one. */
  function answer(back: number, ok = true) {
    const sent = socket().sent.filter((m) => m.type === "patchConfig").at(-1 - back)!;
    const head = { type: "patchResult" as const, requestId: sent.requestId as number, id: sent.id as string };
    socket().say(ok
      ? { ...head, ok, value: sent.value as number }
      : { ...head, ok, error: { code: "out_of_range", message: "Too big." } });
  }

  it("saves an edit only once the robot confirms it, with the value it returned", () => {
    goLive();
    link.patch("a.Drive/kP", 2);
    expect(link.savedEdits).toEqual([]);
    confirm(2, 2.5);
    expect(seen()).toEqual([["a.Drive/kP", 1, 2.5]]);
    expect(loadSavedEdits(ROBOT)).toEqual(link.savedEdits);
  });

  it("does not save an edit the robot refused", () => {
    goLive();
    link.patch("a.Drive/kP", 2);
    const requestId = socket().sent.at(-1)!.requestId as number;
    socket().say({ type: "patchResult", requestId, id: "a.Drive/kP", ok: false, error: { code: "out_of_range", message: "Too big." } });
    expect(link.savedEdits).toEqual([]);
    expect(stored.size).toBe(0);
  });

  it("marks a value the robot's own code changed, so that it is never sent back", () => {
    goLive();
    robotSets(9);
    expect(link.values.get("a.Drive/kP")).toBe(9);
    tick(1000);
    expect(loadSavedEdits(ROBOT)).toMatchObject([{ id: "a.Drive/kP", first: 1, value: 9, byRobot: true }]);
    expect(planReapply(link.savedEdits, link.groups, link.values)).toEqual({ send: [], already: [], missing: [] });
    link.resetEdits();
    expect(patches()).toEqual([]);
  });

  it("keeps them when the robot drops out and comes back restarted, and sends nothing by itself", () => {
    goLive();
    confirm(2);
    socket().drop();
    expect(seen()).toEqual([["a.Drive/kP", 1, 2]]);
    tick(500);
    goLive();
    expect(link.values.get("a.Drive/kP")).toBe(1);
    expect(seen()).toEqual([["a.Drive/kP", 1, 2]]);
    expect(socket().sent.map((m) => m.type)).not.toContain("patchConfig");
  });

  it("keeps them after a disconnect and in a new page on the same address", () => {
    goLive();
    confirm(2);
    link.disconnect();
    expect(seen()).toEqual([["a.Drive/kP", 1, 2]]);
    link = newLink();
    link.connect(ROBOT);
    expect(seen()).toEqual([["a.Drive/kP", 1, 2]]);
    // The robot still runs with 2, so the new page takes that for the first value.
    goLive(1, 2);
    confirm(3);
    expect(seen()).toEqual([["a.Drive/kP", 1, 3]]);
  });

  it("shows only the edits of the address in use", () => {
    goLive();
    confirm(2);
    link.connect(OTHER);
    expect(link.savedEdits).toEqual([]);
    goLive();
    confirm(5);
    link.connect(ROBOT);
    expect(seen()).toEqual([["a.Drive/kP", 1, 2]]);
  });

  it("shows and clears them before the first connect, and ignores that call afterwards", () => {
    storeSavedEdits(ROBOT, [kI]);
    storeSavedEdits(OTHER, [kI]);
    link = newLink();
    link.showSavedEdits(ROBOT);
    expect(link.savedEdits).toEqual([kI]);
    link.clearSavedEdits();
    expect(link.savedEdits).toEqual([]);
    expect(loadSavedEdits(ROBOT)).toEqual([]);
    expect(loadSavedEdits(OTHER)).toEqual([kI]);
    link.connect(ROBOT);
    link.showSavedEdits(OTHER);
    expect(link.savedEdits).toEqual([]);
  });

  it("forgets an edit when the value is reset", () => {
    goLive();
    confirm(2);
    confirm(link.initial.get("a.Drive/kP") as number);
    expect(link.savedEdits).toEqual([]);
    expect(loadSavedEdits(ROBOT)).toEqual([]);
  });

  it("does not lose what another tab saved for the same robot", () => {
    goLive();
    storeSavedEdits(ROBOT, [kI]);
    confirm(2);
    expect(seen()).toEqual([["a.Drive/kI", 1, 2], ["a.Drive/kP", 1, 2]]);
  });

  it("keeps them while the page is open when storage is blocked, and says they are not stored", () => {
    vi.stubGlobal("localStorage", undefined);
    goLive();
    confirm(2);
    expect(link.savedEditsStored).toBe(false);
    link.disconnect();
    link.connect(ROBOT);
    expect(seen()).toEqual([["a.Drive/kP", 1, 2]]);
    link.clearSavedEdits();
    expect(link.savedEdits).toEqual([]);
  });

  it("forgets a change of the robot's own that it took back itself", () => {
    goLive();
    robotSets(5);
    tick(1000);
    expect(loadSavedEdits(ROBOT)).toHaveLength(1);
    robotSets(1);
    expect(rows()).toEqual([]);
    tick(1000);
    expect(loadSavedEdits(ROBOT)).toEqual([]);
    // Also in a page that was loaded in between, for which 5 was the value at first sight.
    robotSets(5);
    tick(1000);
    link.disconnect();
    link = newLink();
    link.connect(ROBOT);
    goLive(1, 5);
    expect(rows()).toEqual([["kP", 1, 5, true]]);
    robotSets(1);
    tick(1000);
    expect(rows()).toEqual([]);
    socket().drop();
    tick(500);
    goLive();
    tick(1000);
    expect(rows()).toEqual([]);
    expect(loadSavedEdits(ROBOT)).toEqual([]);
  });

  it("shows the robot's own change again when the user's edit of it is reset", () => {
    goLive();
    robotSets(7);
    const check = () => expect(rows()).toEqual([["kP", 1, 7, true]]);
    confirm(9);
    expect(rows()).toEqual([["kP", 7, 9, false]]);
    confirm(7);
    check();
    tick(1500);
    check();
    confirm(9);
    // Two quick ones, and a page in between.
    confirm(8);
    link.saveNow();
    link = newLink();
    link.connect(ROBOT);
    goLive(1, 8);
    confirm(7);
    check();
    expect(link.initial.get("a.Drive/kP")).toBe(1);
    expect(loadSavedEdits(ROBOT)).toMatchObject([{ first: 1, value: 7, byRobot: true }]);
  });

  it("remembers the robot's own change again when an edit after a restart is reset", () => {
    goLive();
    robotSets(7);
    tick(1000);
    socket().drop();
    tick(500);
    goLive();
    confirm(9);
    confirm(1);
    tick(1500);
    expect(rows()).toEqual([["kP", 1, 7, true]]);
  });

  it("does not bring it back from another tab", () => {
    goLive();
    const first = { link, socket: socket() };
    link = newLink();
    link.connect(ROBOT);
    goLive();
    const both = (value: number) => {
      for (const s of [first.socket, socket()]) s.say({ type: "configValues", revision: 1, values: [{ id: "a.Drive/kP", value }] });
      tick(1000);
      for (const s of [first.socket, socket()]) s.say({ type: "pong", t: clock });
    };
    both(5);
    both(1);
    both(1);
    for (const l of [first.link, link]) expect(l.currentValues).toEqual([]);
    expect(loadSavedEdits(ROBOT)).toEqual([]);
    first.link.disconnect();
  });

  it("takes a new list without a hello for a change, not for a restart", () => {
    goLive();
    robotSets(5);
    tick(1000);
    socket().say(schema(2, 1));
    expect(rows()).toEqual([]);
  });

  it("stores what is waiting when the page is left", () => {
    goLive();
    robotSets(5);
    link.saveNow();
    expect(loadSavedEdits(ROBOT)).toMatchObject([{ value: 5 }]);
  });

  it("gives the user's own edit of a listed field, and only that", () => {
    goLive();
    expect(link.editOf("a.Drive/kP")).toBeUndefined();
    robotSets(5);
    tick(1000);
    expect(link.editOf("a.Drive/kP")).toBeUndefined();
    confirm(6);
    expect(link.editOf("a.Drive/kP")).toMatchObject({ first: 5, value: 6 });
    storeSavedEdits(ROBOT, [kI, { ...kI, id: "a.Drive/kP", type: "int" }]);
    link.connect(ROBOT);
    goLive();
    expect(link.editOf("a.Drive/kP")).toBeUndefined();
    expect(link.editOf("a.Drive/kI")).toBeUndefined();
  });

  it("lists the robot's own changes at once, and keeps them when it restarts", () => {
    goLive(1, 0);
    robotSets(0.5);
    expect(rows()).toEqual([["kP", 0, 0.5, true]]);
    tick(1000);
    socket().drop();
    expect(rows()).toEqual([["kP", 0, 0.5, true]]);
    tick(500);
    goLive(1, 0);
    expect(rows()).toEqual([["kP", 0, 0.5, true]]);
    expect(link.setupJava).toBe(
      "// Remembered, not what the robot has now: Drive.kP. Press Init, and if this line stays, check them by hand.\nDrive.kP = 0.5;",
    );
    // In a new page, before it connects.
    link.disconnect();
    link = newLink();
    link.showSavedEdits(ROBOT);
    expect(rows()).toEqual([["kP", 0, 0.5, true]]);
    expect(link.state).toBe("off");
  });

  it("stores a counter about once a second, and nothing while it stands still", () => {
    goLive(1, 0);
    const write = vi.spyOn(localStorage, "setItem");
    for (let i = 1; i <= 40; i++) {
      robotSets(i);
      tick(250);
    }
    expect(write.mock.calls.length).toBeGreaterThanOrEqual(8);
    expect(write.mock.calls.length).toBeLessThanOrEqual(10);
    tick(2000);
    const before = write.mock.calls.length;
    for (let i = 0; i < 20; i++) {
      robotSets(40);
      tick(250);
    }
    expect(write).toHaveBeenCalledTimes(before);
  });

  it("stores what is waiting when the link is lost, closed or moved", () => {
    const savedValue = () => loadSavedEdits(ROBOT).map((e) => e.value);
    goLive(1, 0);
    robotSets(5);
    expect(savedValue()).toEqual([]);
    socket().drop();
    expect(savedValue()).toEqual([5]);
    tick(500);
    goLive(1, 0);
    robotSets(6);
    link.disconnect();
    expect(savedValue()).toEqual([6]);
    link.connect(ROBOT);
    goLive(1, 0);
    robotSets(7);
    link.connect(OTHER);
    expect(savedValue()).toEqual([7]);
    expect(loadSavedEdits(OTHER)).toEqual([]);
    const write = vi.spyOn(localStorage, "setItem");
    tick(400);
    expect(write).not.toHaveBeenCalled();
  });

  it("never overwrites a user edit with the robot's own change, not even one from another tab", () => {
    goLive();
    robotSets(9);
    const other: SavedEdit = { ...kI, id: "a.Drive/kP", path: ["kP"], value: 4 };
    storeSavedEdits(ROBOT, [kI, other]);
    tick(1000);
    expect(loadSavedEdits(ROBOT)).toEqual([kI, other]);
    expect(rows()).toEqual([["kP", 1, 4, false], ["kI", 1, 2, false]]);
  });

  it("goes on in memory when the browser refuses to store the robot's own changes", () => {
    vi.stubGlobal("localStorage", undefined);
    goLive(1, 0);
    robotSets(5);
    tick(1000);
    expect(link.savedEditsStored).toBe(false);
    robotSets(6);
    socket().drop();
    tick(500);
    goLive(1, 0);
    expect(rows()).toEqual([["kP", 0, 6, true]]);
  });

  it("goes back to the value from just before the first edit, not the one at boot", () => {
    goLive(1, 0);
    robotSets(0.5);
    tick(1000);
    link.patch("a.Drive/kP", 0.6);
    // The robot's list of values may arrive before its answer.
    robotSets(0.6);
    answer(0);
    expect(rows()).toEqual([["kP", 0.5, 0.6, false]]);
    expect(link.initial.get("a.Drive/kP")).toBe(0.5);
    confirm(0.7);
    expect(rows()).toEqual([["kP", 0.5, 0.7, false]]);
    link.resetEdits();
    expect(patches().at(-1)).toEqual(["a.Drive/kP", 0.5]);
    answer(0);
    // Back to the change the robot made itself.
    expect(rows()).toEqual([["kP", 0, 0.5, true]]);
    expect(loadSavedEdits(ROBOT)).toMatchObject([{ first: 0, value: 0.5, byRobot: true }]);
  });

  it("keeps the first value over two quick edits, and over a reset between them", () => {
    goLive();
    link.patch("a.Drive/kP", 2);
    robotSets(2);
    link.patch("a.Drive/kP", 3);
    answer(1);
    answer(0);
    expect(rows()).toEqual([["kP", 1, 3, false]]);
    expect(link.initial.get("a.Drive/kP")).toBe(1);

    link.clearSavedEdits();
    link.patch("a.Drive/kP", 4);
    link.patch("a.Drive/kP", 3);
    robotSets(4);
    link.patch("a.Drive/kP", 5);
    answer(2);
    answer(1);
    answer(0);
    expect(rows()).toEqual([["kP", 3, 5, false]]);
  });

  it("does not take the first value from a refused edit", () => {
    goLive();
    robotSets(2);
    link.patch("a.Drive/kP", 99);
    answer(0, false);
    expect(link.initial.get("a.Drive/kP")).toBe(1);
    expect(rows()).toEqual([["kP", 1, 2, true]]);
    link.patch("a.Drive/kP", 99);
    robotSets(3);
    link.patch("a.Drive/kP", 4);
    answer(1, false);
    answer(0);
    expect(rows()).toEqual([["kP", 3, 4, false]]);
  });

  it("counts null as the value from before the first edit", () => {
    goLive();
    socket().say({ type: "configValues", revision: 1, values: [{ id: "a.Drive/kP", value: null }] });
    confirm(2);
    expect(rows()).toEqual([["kP", null, 2, false]]);
    expect(link.initial.get("a.Drive/kP")).toBeNull();
    link.resetEdits();
    expect(patches()).toEqual([["a.Drive/kP", 2]]);
  });

  it("keeps a user edit that an OpMode's init overwrites, and offers it again", () => {
    goLive();
    confirm(2);
    robotSets(0.5);
    tick(1000);
    expect(rows()).toEqual([["kP", 1, 2, false]]);
    expect(planReapply(link.savedEdits, link.groups, link.values).send).toMatchObject([{ now: "0.5", saved: "2" }]);
  });

  it("gives a reloaded page the same first value as the card", () => {
    goLive();
    confirm(2);
    link.disconnect();
    link = newLink();
    link.connect(ROBOT);
    goLive(1, 2);
    expect(link.initial.get("a.Drive/kP")).toBe(1);
    expect(rows()).toEqual([["kP", 1, 2, false]]);
  });

  it("resets only user edits the robot can take back", () => {
    const gone = { ...kI, id: "a.Drive/gone" };
    const text: SavedEdit = { ...kI, id: "a.Drive/kP", path: ["kP"], type: "string", first: "x", value: "y" };
    storeSavedEdits(ROBOT, [gone, text]);
    link.connect(ROBOT);
    link.resetEdits();
    goLive();
    link.resetEdits();
    expect(patches()).toEqual([]);

    storeSavedEdits(ROBOT, [{ ...text, type: "double", first: null, value: 2 }]);
    link.connect(ROBOT);
    goLive();
    link.resetEdits();
    expect(patches()).toEqual([]);

    storeSavedEdits(ROBOT, [{ ...text, type: "double", first: 1.5, value: 2 }]);
    link.connect(ROBOT);
    goLive();
    link.resetEdits();
    expect(patches()).toEqual([["a.Drive/kP", 1.5]]);
  });

  it("clears the card until something changes again", () => {
    goLive(1, 0);
    confirm(2);
    robotSets(3);
    link.clearSavedEdits();
    expect(rows()).toEqual([]);
    expect(link.initial.get("a.Drive/kP")).toBe(3);
    tick(3000);
    expect(rows()).toEqual([]);
    expect(loadSavedEdits(ROBOT)).toEqual([]);
    robotSets(4);
    expect(rows()).toEqual([["kP", 3, 4, true]]);
  });
});

describe("the Java for setConstants()", () => {
  const ROBOT = "ws://robot:8030";
  const KODI = "team.KodiConfig";
  const TUNED: Record<string, number> = {
    hV: 0.7, hA: 1, hBr: 300, vV: 0.7, vA: 1, vBr: 300, rV: 0.3, rA: 0.5, rBr: 30,
    toleranceXY: 20, toleranceR: 3, targetR: 350, targetT: 1.5,
  };
  const ZERO = Object.fromEntries(Object.keys(TUNED).map((name) => [name, 0]));
  const pursuit = (vV: number, hV = 0.7) =>
    `KodiConfig.applyPursuitConstants(\n        ${hV}, 1, 300,\n        ${vV}, 1, 300,\n        0.3, 0.5, 30);`;

  beforeEach(() => {
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  function live(values: Record<string, number>) {
    socket().open();
    socket().say({ type: "hello", protocol: 1, server: "test", version: "1" });
    socket().say({
      type: "configSchema",
      revision: 1,
      groups: [{
        id: KODI,
        name: "KodiConfig",
        fields: Object.entries(values).map(([name, value]) => ({ id: `${KODI}/${name}`, path: [name], type: "double", value })),
      }],
    });
  }
  function confirm(name: string, value: number) {
    link.patch(`${KODI}/${name}`, value);
    const { requestId, id } = socket().sent.at(-1) as { requestId: number; id: string };
    socket().say({ type: "patchResult", requestId, id, ok: true, value });
  }

  const robotSets = (values: Record<string, number>, to = socket()) =>
    to.say({
      type: "configValues", revision: 1,
      values: Object.entries(values).map(([name, value]) => ({ id: `${KODI}/${name}`, value })),
    });
  const restart = (values = ZERO) => {
    socket().drop();
    tick(500);
    live(values);
  };
  const reload = (values: Record<string, number>) => {
    link.saveNow();
    link = newLink();
    link.connect(ROBOT);
    live(values);
  };
  const row = (name: string) => link.currentValues.find((edit) => edit.id === `${KODI}/${name}`);
  const code = () => link.setupJava.split("\n").filter((line) => !line.startsWith("//")).join("\n");
  const notes = () => link.setupJava.split("\n").filter((line) => line.startsWith("//"));
  const names = (...without: string[]) => Object.keys(TUNED).slice(0, 9).filter((n) => !without.includes(n)).join(", ");
  const remembered = (list: string) => [`// Remembered, not what the robot has now: ${list}. Press Init, and if this line stays, check them by hand.`];
  const offline = (list: string) => [`// Not connected. These are the last values seen from the robot: ${list}.`];

  it("holds all the real numbers after one edit, a restart and a reload", () => {
    live(TUNED);
    expect(link.setupJava).toBe("");
    confirm("vV", 0.9);
    expect(link.setupJava).toBe(pursuit(0.9));
    restart();
    expect(code()).toBe(pursuit(0.9));
    expect(notes()).toEqual(remembered(names("vV")));
    tick(2000);
    expect(code()).toBe(pursuit(0.9));
    link.disconnect();
    expect(code()).toBe(pursuit(0.9));
    expect(notes()).toEqual(offline(names("vV")));
    link = newLink();
    link.showSavedEdits(ROBOT);
    expect(code()).toBe(pursuit(0.9));
    expect(notes()).toEqual(offline(names("vV")));
  });

  it("says nothing more about remembered numbers once Init sets them", () => {
    live(ZERO);
    robotSets(TUNED);
    expect(notes()).toEqual([]);
    restart();
    expect(notes()).toEqual(remembered(Object.keys(TUNED).join(", ")));
    robotSets({ ...TUNED, hV: 0.8 });
    expect(notes()).toEqual([]);
    expect(link.setupJava).toContain(pursuit(0.7, 0.8));
  });

  it("holds the number a reset went back to", () => {
    live(TUNED);
    confirm("vV", 0.9);
    confirm("hV", 0.8);
    tick(1000);
    confirm("vV", 0.7);
    restart();
    expect(code()).toBe(pursuit(0.7, 0.8));
  });

  it("keeps the numbers through Clear, which alone show nothing and send nothing", () => {
    live(TUNED);
    confirm("vV", 0.9);
    link.clearSavedEdits();
    expect(link.setupJava).toBe("");
    const sent = socket().sent.length;
    link.resetEdits();
    expect(socket().sent).toHaveLength(sent);
    restart();
    tick(1000);
    expect([link.currentValues, link.setupJava]).toEqual([[], ""]);
    confirm("hV", 0.5);
    expect(code()).toBe(pursuit(0.9, 0.5));
  });

  it("keeps them in memory when the browser stores nothing", () => {
    vi.stubGlobal("localStorage", undefined);
    live(TUNED);
    confirm("vV", 0.9);
    restart();
    confirm("hV", 0.5);
    expect(code()).toBe(pursuit(0.9, 0.5));
  });

  describe("a value that really went back to 0", () => {
    const NO_HA = { ...TUNED, hA: 0 };
    const withoutHa = pursuit(0.7, 0.9).replace("0.9, 1,", "0.9, 0,");

    it.each<[string, () => void]>([
      ["at once", () => {}],
      ["after a brief drop", () => restart(NO_HA)],
      ["after a restart", () => restart()],
      ["after a reload", () => reload(NO_HA)],
    ])("is 0 in the Java after a reset, %s", (_, then) => {
      live(NO_HA);
      confirm("hA", 5);
      tick(1500);
      link.resetEdits();
      const { requestId, id, value } = socket().sent.at(-1) as { requestId: number; id: string; value: number };
      expect(value).toBe(0);
      socket().say({ type: "patchResult", requestId, id, ok: true, value });
      then();
      confirm("hV", 0.9);
      expect(code()).toBe(withoutHa);
      expect(link.setupJava).not.toContain("has not seen");
      tick(1500);
      expect(code()).toBe(withoutHa);
    });

    it("is 0 in another tab too, which only hears of it", () => {
      live(NO_HA);
      robotSets({ hA: 5 });
      tick(1000);
      robotSets({ hA: 0 });
      confirm("hV", 0.9);
      expect(code()).toBe(withoutHa);
      reload(NO_HA);
      expect(code()).toBe(withoutHa);
    });
  });

  describe("a number that setConstants() no longer sets", () => {
    const { hA: _, ...others } = TUNED;
    const gone = () => {
      expect(notes()).toEqual([]);
      expect(link.setupJava).toContain(pursuit(0.7).replace("0.7, 1,", "0.7, 0,"));
      expect(row("hA")).toBeUndefined();
      tick(1500);
      expect(loadSavedEdits(ROBOT).some((edit) => edit.id === `${KODI}/hA`)).toBe(false);
      restart();
      expect(notes()).toEqual(remembered(Object.keys(others).join(", ")));
    };
    beforeEach(() => {
      live(ZERO);
      robotSets(TUNED);
      tick(1500);
      restart();
      expect(code()).toContain(pursuit(0.7));
    });

    it("is gone after Init", () => {
      // 0 to 0 is not in the message.
      robotSets(others);
      gone();
    });
    it("is gone when Init ran while the link was down", () => {
      restart({ ...TUNED, hA: 0 });
      gone();
    });
    it("is gone when Init ran before a reload", () => {
      reload({ ...TUNED, hA: 0 });
      gone();
    });
    it("stays, with words that are true, while only one argument is set", () => {
      robotSets({ hV: 0.7 });
      expect(code()).toContain(pursuit(0.7));
      expect(notes()).toEqual(remembered(Object.keys(TUNED).slice(1).join(", ")));
    });
    it("is gone under an edit of the user's too", () => {
      confirm("hA", 5);
      robotSets(others);
      expect(link.editOf(`${KODI}/hA`)?.first).toBe(0);
      confirm("hA", 0);
      gone();
    });
    it("is not taken for gone when the user set two numbers before Init", () => {
      confirm("hV", 0.8);
      confirm("vV", 0.8);
      reload({ ...ZERO, hV: 0.8, vV: 0.8 });
      expect(code()).toContain(pursuit(0.8, 0.8));
      expect(notes()).toEqual(remembered(Object.keys(TUNED).filter((n) => n !== "hV" && n !== "vV").join(", ")));
    });
  });

  it("does not take two numbers the user went back to before Init for setConstants()", () => {
    live(TUNED);
    confirm("hV", 0.9);
    confirm("vV", 0.9);
    restart();
    // Both edits undone, so nothing says any more that the user set these.
    confirm("hV", 0.7);
    confirm("vV", 0.7);
    for (const again of [restart, reload]) {
      again({ ...ZERO, hV: 0.7, vV: 0.7 });
      confirm("hA", 2);
      expect(code()).toBe(pursuit(0.7).replace("0.7, 1,", "0.7, 2,"));
      expect(notes()).toEqual(remembered(names("hV", "vV", "hA")));
      confirm("hA", 0);
    }
  });

  it("does not mark setConstantsRan or overwrite remembered args to 0 when undoing 7 of 13 call args and reloading before Init", () => {
    live(TUNED);
    tick(1500);
    const seven = ["hV", "hA", "hBr", "vV", "vA", "vBr", "rV"] as const;
    for (const name of seven) confirm(name, TUNED[name] + 1);
    restart();
    for (const name of seven) confirm(name, TUNED[name]);
    const undoneValues = {
      ...ZERO,
      ...Object.fromEntries(seven.map((name) => [name, TUNED[name]])),
    };
    reload(undoneValues);
    tick(1500);
    // Remaining 6 remembered args must still hold their real seen values, not 0.
    const saved = loadSaved(ROBOT);
    for (const name of ["rA", "rBr", "toleranceXY", "toleranceR", "targetR", "targetT"] as const) {
      expect(saved.seen[`${KODI}/${name}`]).toBe(TUNED[name]);
    }
    confirm("rA", 0.8);
    expect(code()).toContain("0.3, 0.8, 30);");
    expect(notes()).toEqual(remembered("rBr"));
    // Once Init genuinely runs, setConstantsRan fires and clears patched records.
    robotSets(TUNED);
    tick(1500);
    expect(loadSaved(ROBOT).patched).toEqual({});
  });

  it("does not mark setConstantsRan when editing 2+ args before Init, clicking Clear, and reloading before Init", () => {
    // Fresh robot (empty seen).
    live(ZERO);
    confirm("hV", 0.8);
    confirm("vV", 0.9);
    link.clearSavedEdits();
    reload({ ...ZERO, hV: 0.8, vV: 0.9 });
    tick(1500);
    expect(loadSaved(ROBOT).seen).toEqual({});
    expect(loadSaved(ROBOT).patched).toEqual({ [`${KODI}/hV`]: 0.8, [`${KODI}/vV`]: 0.9 });
    // An edit made now is still pre-Init, so Init moves its first value to what setConstants() sets.
    confirm("hA", 2);
    expect(link.editOf(`${KODI}/hA`)?.beforeInit).toBe(true);
    robotSets(TUNED);
    expect(link.editOf(`${KODI}/hA`)?.first).toBe(1);
    expect(loadSaved(ROBOT).patched).toEqual({});

    // Restarted robot with remembered seen values: Clear + reload before Init keeps them intact.
    tick(1500);
    restart();
    confirm("hV", 0.8);
    confirm("vV", 0.9);
    link.clearSavedEdits();
    reload({ ...ZERO, hV: 0.8, vV: 0.9 });
    tick(1500);
    expect(loadSaved(ROBOT).seen[`${KODI}/hBr`]).toBe(300);
    expect(loadSaved(ROBOT).seen[`${KODI}/targetR`]).toBe(350);
    // Restarting to all 0 clears the pre-Init patched records.
    restart(ZERO);
    expect(loadSaved(ROBOT).patched).toEqual({});
  });

  describe("a remembered number, edited and reset before Init", () => {
    const reset = () => {
      link.resetEdits();
      const { requestId, id, value } = socket().sent.at(-1) as { requestId: number; id: string; value: number };
      socket().say({ type: "patchResult", requestId, id, ok: true, value });
      robotSets({ hV: value });
    };
    it.each<[string, () => void]>([
      ["seen only", () => live(TUNED)],
      ["with a row", () => { live(ZERO); robotSets(TUNED); }],
    ])("is known again, %s", (_, start) => {
      start();
      tick(1500);
      restart();
      confirm("hV", 0.8);
      tick(1500);
      reset();
      confirm("vV", 0.9);
      const after = () => {
        expect(code()).toContain(pursuit(0.9));
        expect(notes()[0]).toContain("now: hV, hA");
      };
      after();
      tick(1500);
      after();
      reload({ ...ZERO, vV: 0.9 });
      after();
    });

    it("is known in another tab that only heard of it", () => {
      live(ZERO);
      robotSets(TUNED);
      tick(1500);
      restart();
      robotSets({ hV: 0.8 });
      tick(1500);
      robotSets({ hV: 0 });
      tick(1500);
      // Without the other tab's stored edit the 0.8 may be the robot's own, but it is not lost in silence.
      expect(notes()[0]).toContain("hV");
    });

    it("is the number an undo before Init went back to", () => {
      live(TUNED);
      confirm("hV", 0.9);
      tick(1500);
      restart();
      reset();
      restart();
      confirm("vV", 0.8);
      expect(code()).toBe(pursuit(0.8));
    });
  });

  it("does not take a restart without a new hello for values set to 0", () => {
    live(TUNED);
    confirm("vV", 0.9);
    tick(1000);
    // The class was loaded again: everything is 0 at once.
    robotSets(ZERO);
    expect(code()).toBe(pursuit(0.9));
    expect(notes()).toEqual(remembered(names("vV")));
    tick(1000);
    restart();
    expect(code()).toBe(pursuit(0.9));
  });

  it("hears nothing more from a session that ended", () => {
    live(TUNED);
    confirm("vV", 0.9);
    const old = socket();
    old.drop();
    robotSets({ hA: 0 }, old);
    expect(code()).toBe(pursuit(0.9));
    tick(500);
    socket().open();
    socket().say({ type: "hello", protocol: 1, server: "test", version: "1" });
    // Before the new list there is nothing it could be about.
    robotSets({ hA: 0 });
    live(ZERO);
    expect(code()).toBe(pursuit(0.9));
  });

  describe("an edit from before the first Init", () => {
    const first = () => link.editOf(`${KODI}/hV`)?.first;
    const stored = () => loadSavedEdits(ROBOT).find((e) => e.id === `${KODI}/hV`)?.first;

    it("goes back to what setConstants() set", () => {
      live(ZERO);
      confirm("hV", 0.9);
      expect(first()).toBe(0);
      robotSets(TUNED);
      expect(first()).toBe(0.7);
      link.resetEdits();
      expect(socket().sent.at(-1)).toMatchObject({ id: `${KODI}/hV`, value: 0.7 });
      const { requestId, id } = socket().sent.at(-1) as { requestId: number; id: string };
      socket().say({ type: "patchResult", requestId, id, ok: true, value: 0.7 });
      expect(first()).toBeUndefined();
      // Again a change of the robot's own, as the other arguments are.
      expect(row("hV")).toMatchObject({ first: 0, value: 0.7, byRobot: true });
      tick(3000);
      expect(loadSavedEdits(ROBOT).every((edit) => edit.byRobot)).toBe(true);
    });

    it("keeps that, also for a later edit, a drop and a reload", () => {
      live(ZERO);
      confirm("hV", 0.9);
      robotSets(TUNED);
      tick(2000);
      expect([first(), stored(), link.initial.get(`${KODI}/hV`)]).toEqual([0.7, 0.7, 0.7]);
      robotSets({ hV: 0.6 });
      expect(first()).toBe(0.7);
      confirm("hV", 0.95);
      expect(first()).toBe(0.7);
      restart();
      expect(first()).toBe(0.7);
      reload(ZERO);
      expect(first()).toBe(0.7);
    });

    it("keeps it when the link drops right after Init, and finds it after a reload in between", () => {
      live(ZERO);
      confirm("hV", 0.9);
      robotSets(TUNED);
      restart(TUNED);
      expect([first(), stored()]).toEqual([0.7, 0.7]);

      link.clearSavedEdits();
      restart();
      confirm("hV", 0.9);
      reload(TUNED);
      expect(first()).toBe(0.7);
      tick(2000);
      expect(stored()).toBe(0.7);
    });

    it("stays at a real 0 for an edit made after Init, also when a tuner changes the field", () => {
      const now = { ...TUNED, hV: 0 };
      live(ZERO);
      robotSets(now);
      confirm("hV", 0.9);
      robotSets({ hV: 0.5 });
      tick(2000);
      expect([first(), stored()]).toEqual([0, 0]);
      restart(now);
      reload({ ...now, hV: 0.6 });
      tick(2000);
      expect([first(), stored()]).toEqual([0, 0]);
    });

    it("stays at 0 when Init left the field alone, whatever changes it later", () => {
      live(ZERO);
      confirm("hV", 0.9);
      const { hV: _, ...others } = TUNED;
      robotSets(others);
      robotSets({ hV: 0.5 });
      expect([first(), stored()]).toEqual([0, 0]);
    });

    it("is what Init set while the first patch waited for its answer", () => {
      live(ZERO);
      link.patch(`${KODI}/hV`, 0.9);
      const { requestId, id } = socket().sent.at(-1) as { requestId: number; id: string };
      robotSets(TUNED);
      socket().say({ type: "patchResult", requestId, id, ok: true, value: 0.9 });
      expect([first(), stored()]).toEqual([0.7, 0.7]);
    });

    it("waits for the answer to a patch of the field", () => {
      live(ZERO);
      confirm("hV", 0.9);
      link.patch(`${KODI}/hV`, 0.95);
      robotSets({ hV: 0.95 });
      expect(first()).toBe(0);
      const { requestId, id } = socket().sent.at(-1) as { requestId: number; id: string };
      socket().say({ type: "patchResult", requestId, id, ok: true, value: 0.95 });
      tick(2000);
      expect([first(), stored()]).toEqual([0, 0]);
    });

    it("does not take an edit from another tab for a value of the robot's", () => {
      live(ZERO);
      confirm("hV", 0.9);
      const other = { link, socket: socket() };
      link = newLink();
      link.connect(ROBOT);
      live({ ...ZERO, hV: 0.9 });
      // This tab hears the new value just before its timer runs and the other one gets its answer.
      tick(950);
      robotSets({ hV: 0.95 });
      tick(60);
      const mine = link;
      const here = socket();
      [link, sockets] = [other.link, [other.socket]];
      confirm("hV", 0.95);
      other.socket.say({ type: "pong", t: clock });
      here.say({ type: "pong", t: clock });
      expect([first(), stored()]).toEqual([0, 0]);
      tick(2000);
      expect(stored()).toBe(0);
      link.disconnect();
      link = mine;
      expect(first()).toBe(0);
    });
  });
});

describe("telemetry and the screen", () => {
  let frames: Map<number, () => void>;
  let page: { hidden: boolean };
  const say = (seq: number) => socket().say({ type: "telemetry", seq, timeMs: seq, entries: [] });
  const paint = () => {
    const run = [...frames.values()];
    frames.clear();
    for (const f of run) f();
  };
  beforeEach(() => {
    frames = new Map();
    page = { hidden: false };
    let id = 0;
    vi.stubGlobal("requestAnimationFrame", (f: () => void) => (frames.set(++id, f), id));
    vi.stubGlobal("cancelAnimationFrame", (n: number) => void frames.delete(n));
    vi.stubGlobal("document", page);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("is taken once per frame while the page shows, and at once while it is hidden", () => {
    goLive();
    say(1);
    say(2);
    expect(link.seq).toBe(0);
    expect(frames.size).toBe(1);
    paint();
    expect(link.seq).toBe(2);
    say(3);
    page.hidden = true;
    say(4);
    expect(link.seq).toBe(4);
    say(5);
    expect(link.seq).toBe(5);
    page.hidden = false;
    paint();
    expect(link.seq).toBe(5);
    say(6);
    expect(link.seq).toBe(5);
    paint();
    expect(link.seq).toBe(6);
  });
});

describe("recording a run", () => {
  const frame = (seq: number, x: number, withPose = true): ServerMessage => ({
    type: "telemetry",
    seq,
    timeMs: seq * 20,
    ...(withPose ? { pose: { x, y: 0, heading: 0 } } : {}),
    entries: [{ key: "rawSpeed", value: "100" }],
  });

  it("takes only frames with a pose and ends when the connection drops", () => {
    goLive();
    const recorder = new Recorder(link);
    recorder.start();
    const deliver = (m: ServerMessage & { type: "telemetry" }) => {
      socket().say(m);
      recorder.telemetryArrived(m.seq);
    };
    deliver(frame(1, 0) as never);
    deliver(frame(2, 0, false) as never);
    deliver(frame(3, 40) as never);
    expect(recorder.run.x).toEqual([0, 40]);
    expect(recorder.run.raw).toEqual([100, 100]);

    socket().drop();
    recorder.connectionChanged(link.state === "live");
    expect(recorder.recording).toBe(false);
    expect(recorder.ended).toMatch(/connection was lost/);
    expect(recorder.run.x).toHaveLength(2);
  });

  it("ends when the robot's clock goes back, rather than mixing two sessions", () => {
    goLive();
    const recorder = new Recorder(link);
    recorder.start();
    socket().say(frame(5, 0));
    recorder.telemetryArrived(5);
    socket().say(frame(1, 10));
    recorder.telemetryArrived(1);
    expect(recorder.recording).toBe(false);
    expect(recorder.ended).toMatch(/clock restarted/);
    expect(recorder.run.x).toEqual([0]);
    recorder.start();
    expect(recorder.ended).toBeNull();
  });
});

describe("robot address", () => {
  it("defaults to the page's robot, or this computer", () => {
    expect(isServedFromRobot({ hostname: "192.168.43.1", port: "8080", pathname: "/kodi/" })).toBe(true);
    expect(isServedFromRobot({ hostname: "localhost", port: "5173", pathname: "/" })).toBe(false);
    expect(defaultAddress({ hostname: "192.168.43.1", port: "8080", pathname: "/kodi/" })).toBe("192.168.43.1:8030");
    expect(defaultAddress({ hostname: "localhost", port: "5173", pathname: "/" })).toBe("localhost:8030");
    expect(defaultAddress({ hostname: "10.1.2.3", port: "4173", pathname: "/" })).toBe("localhost:8030");
  });

  it("connects on load to the page's robot or a saved address", () => {
    const robot = { hostname: "192.168.43.1", port: "8080", pathname: "/kodi/" };
    const laptop = { hostname: "localhost", port: "5173", pathname: "/" };
    expect(connectsOnLoad(robot, null)).toBe(true);
    expect(connectsOnLoad(laptop, null)).toBe(false);
    expect(connectsOnLoad(laptop, "192.168.43.1")).toBe(true);
    expect(connectsOnLoad(laptop, "")).toBe(false);
    expect(connectsOnLoad(laptop, "  ")).toBe(false);
  });

  it("accepts what people type", () => {
    expect(socketUrl("192.168.43.1")).toBe("ws://192.168.43.1:8030");
    expect(socketUrl(" localhost:9000/ ")).toBe("ws://localhost:9000");
    expect(socketUrl("ws://10.0.0.2:80")).toBe("ws://10.0.0.2:80");
    expect(socketUrl("wss://host:443")).toBe("wss://host:443");
    expect(socketUrl("[::1]:8030")).toBe("ws://[::1]:8030");
    expect(socketUrl("")).toBeNull();
    expect(socketUrl("not an address")).toBeNull();
    expect(socketUrl("host/path")).toBeNull();
  });
});
