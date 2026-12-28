import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectsOnLoad, defaultAddress, isServedFromRobot, socketUrl } from "../src/live/address";
import { RobotConnection, type Socket } from "../src/live/connection.svelte";
import { loadSavedEdits, storeSavedEdits, type SavedEdit } from "../src/live/savedEdits";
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

  it("does not save a value the robot's own code changed", () => {
    goLive();
    socket().say({ type: "configValues", revision: 1, values: [{ id: "a.Drive/kP", value: 9 }] });
    expect(link.values.get("a.Drive/kP")).toBe(9);
    expect(link.savedEdits).toEqual([]);
    expect(stored.size).toBe(0);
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
