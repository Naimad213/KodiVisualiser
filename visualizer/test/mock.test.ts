import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { startMockServer, type MockServer } from "../mock/server";
import { GamepadSlots } from "../mock/slots";
import { RobotConnection, type Socket } from "../src/live/connection.svelte";
import { BrowserGamepad } from "../src/live/gamepad.svelte";
import { NEUTRAL, isNeutral } from "../src/live/gamepadMap";
import type {
  ActiveOpMode,
  ClientMessage,
  GamepadId,
  GamepadValues,
  ServerMessage,
} from "../src/protocol/messages";
import { parseServerMessage } from "../src/protocol/validate";

const DRIVE = "org.firstinspires.ftc.teamcode.Drive";
const TUNING = "org.firstinspires.ftc.teamcode.kodi.utils.KodiConfig";

let server: MockServer;
let socket: WebSocket;
let received: ServerMessage[];
let invalid: string[];

type Of<T extends ServerMessage["type"]> = Extract<ServerMessage, { type: T }>;

/** The next message of a type, taken off the queue. */
async function next<T extends ServerMessage["type"]>(
  type: T,
  where: (message: Of<T>) => boolean = () => true,
): Promise<Of<T>> {
  return vi.waitFor(() => {
    const index = received.findIndex((m) => m.type === type && where(m as Of<T>));
    if (index < 0) throw new Error(`no ${type} yet`);
    return received.splice(index, 1)[0] as Of<T>;
  });
}

const send = (message: ClientMessage | string) =>
  socket.send(typeof message === "string" ? message : JSON.stringify(message));

const connect = async () => {
  const messages: ServerMessage[] = [];
  const client = new WebSocket(`ws://127.0.0.1:${server.port}`);
  client.on("message", (data) => {
    const parsed = parseServerMessage(data.toString());
    if (parsed.ok) messages.push(parsed.message);
  });
  await new Promise((resolve) => client.once("open", resolve));
  client.send(JSON.stringify({ type: "hello", protocol: 1 }));
  return { client, messages };
};

const pad = (values: Partial<GamepadValues> = {}, id: GamepadId = 1): ClientMessage => ({
  type: "gamepad", id, t: performance.now(), lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0, buttons: 0, ...values,
});

/** Start the autonomous OpMode without asking for it over the socket. */
const runAuto = () => {
  server.robot.command({ type: "opMode", requestId: 0, action: "init", name: "Auto Pursuit" });
  server.robot.command({ type: "opMode", requestId: 0, action: "start" });
};

let requestId = 0;
async function patch(id: string, value: boolean | number | string, revision = 1) {
  send({ type: "patchConfig", requestId: ++requestId, revision, id, value });
  return next("patchResult", (m) => m.requestId === requestId);
}

beforeEach(async () => {
  // The shared setup fakes Date; sockets and timers here need the real ones.
  vi.useRealTimers();
  server = await startMockServer(0);
  received = [];
  invalid = [];
  socket = new WebSocket(`ws://127.0.0.1:${server.port}`);
  socket.on("message", (data) => {
    const parsed = parseServerMessage(data.toString());
    if (parsed.ok) received.push(parsed.message);
    else invalid.push(`${parsed.error}: ${data.toString()}`);
  });
  await new Promise((resolve) => socket.once("open", resolve));
});

afterEach(async () => {
  expect(invalid).toEqual([]);
  socket.terminate();
  await server.close();
});

describe("mock robot", () => {
  it("answers hello with the schema and the route, then streams telemetry", async () => {
    runAuto();
    send({ type: "hello", protocol: 1 });
    expect(await next("hello")).toMatchObject({ protocol: 1 });
    const schema = await next("configSchema");
    const types = new Set(schema.groups.flatMap((g) => g.fields.map((f) => f.type)));
    expect([...types].sort()).toEqual(
      ["boolean", "double", "enum", "float", "int"],
    );
    expect((await next("path")).paths.length).toBeGreaterThan(0);
    const first = await next("telemetry");
    const later = await next("telemetry", (m) => m.seq > first.seq + 5);
    expect(later.pose).not.toEqual(first.pose);
  });

  it("sends nothing to a client that has not said hello", async () => {
    send({ type: "ping", t: 1 });
    send({ type: "patchConfig", requestId: 1, revision: 1, id: `${DRIVE}/running`, value: false });
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(received).toEqual([]);
    expect(server.robot.values().get(`${DRIVE}/running`)).toBe(true);
  });

  it("closes a client with another protocol version", async () => {
    const closed = new Promise((resolve) => socket.once("close", resolve));
    send({ type: "hello", protocol: 2 });
    expect(await next("error")).toMatchObject({ code: "protocol_mismatch" });
    await closed;
  });

  it("applies a patch, reports bad ones and changes how it drives", async () => {
    runAuto();
    send({ type: "hello", protocol: 1 });
    await next("configSchema");
    await next("path");

    expect(await patch(`${DRIVE}/route`, "SHUTTLE")).toMatchObject({ ok: true });
    expect((await next("path")).paths[0].points).toHaveLength(3);

    expect(await patch(`${DRIVE}/running`, false)).toMatchObject({ ok: true, value: false });
    const stopped = await next("telemetry", (m) =>
      m.entries.some((e) => e.value === "stopped"),
    );
    const after = await next("telemetry", (m) => m.seq > stopped.seq + 3);
    expect(after.pose).toEqual(stopped.pose);

    expect(await patch(`${DRIVE}/lapCount`, -1)).toMatchObject({
      ok: false,
      error: { code: "out_of_range" },
    });
    expect(await patch(`${DRIVE}/route`, "ZIGZAG")).toMatchObject({
      ok: false,
      error: { code: "bad_option" },
    });
    expect(await patch(`${DRIVE}/nothing`, 1)).toMatchObject({
      ok: false,
      error: { code: "unknown_field" },
    });
  });

  it("has KodiConfig at 0 until an OpMode of the team is initialised, each time", async () => {
    const init = (name: string) => send({ type: "opMode", requestId: ++requestId, action: "init", name });
    const stop = () => send({ type: "opMode", requestId: ++requestId, action: "stop" });
    send({ type: "hello", protocol: 1 });
    const kodi = (await next("configSchema")).groups.find((g) => g.id === TUNING)!;
    expect(kodi.fields.map((f) => f.value)).toEqual(kodi.fields.map(() => 0));
    // The SDK's own OpModes do not run the team's code.
    init("Test Gamepad");
    await next("opModes", (m) => m.active.status === "INIT");
    expect(server.robot.values().get(`${TUNING}/hV`)).toBe(0);
    stop();
    init("Drive");
    const values = new Map((await next("configValues")).values.map((v) => [v.id, v.value]));
    expect(values.get(`${TUNING}/hV`)).toBe(0.7);
    expect(values.size).toBe(kodi.fields.length);
    // setConstants() replaces a live edit at the next init.
    expect(await patch(`${TUNING}/hV`, 0.9)).toMatchObject({ ok: true });
    stop();
    await next("opModes", (m) => m.active.status === "STOPPED");
    expect(server.robot.values().get(`${TUNING}/hV`)).toBe(0.9);
    init("Pursuit Tuner");
    await vi.waitFor(() => expect(server.robot.values().get(`${TUNING}/hV`)).toBe(0.7));
  });

  it("drives its route with the follower and obeys its tuning values", async () => {
    runAuto();
    send({ type: "hello", protocol: 1 });
    await next("configSchema");
    const pathing = (m: { entries: { key: string; value: string }[] }) =>
      m.entries.find((e) => e.key === "Pathing")!.value;

    expect(pathing(await next("telemetry"))).toBe("RUNNING");
    expect(await patch(`${TUNING}/hV`, 0)).toMatchObject({ ok: true });
    expect(await patch(`${TUNING}/vV`, 0)).toMatchObject({ ok: true });
    expect(await patch(`${TUNING}/rV`, 0)).toMatchObject({ ok: true });
    // With no power allowed the robot stays where it is.
    received.length = 0;
    const held = await next("telemetry");
    const later = await next("telemetry", (m) => m.seq > held.seq + 4);
    expect(later.pose).toEqual(held.pose);

    // A route started with those values refuses to run, and says why.
    expect(await patch(`${DRIVE}/route`, "CORNERS")).toMatchObject({ ok: true });
    received.length = 0;
    expect(pathing(await next("telemetry"))).toBe("NOT_TUNED: set hV, vV, rV");
  });

  it("lists its OpModes and walks them through init, start and stop", async () => {
    const opMode = async (message: { action: "init"; name: string } | { action: "start" | "stop" }) => {
      send({ type: "opMode", requestId: ++requestId, ...message } as ClientMessage);
      return next("opModeResult", (m) => m.requestId === requestId);
    };
    send({ type: "hello", protocol: 1 });
    await next("configSchema");
    const first = await next("opModes");
    expect(first.opModes.map((o) => o.name)).toEqual(["Auto Pursuit", "Drive", "Pursuit Tuner", "Test Gamepad"]);
    expect(first.opModes.at(-1)!.flavor).toBe("UTILITY");
    expect(first.active).toEqual({ name: null, status: "STOPPED" });

    expect(await opMode({ action: "init", name: "Auto Pursuit" })).toMatchObject({ ok: true });
    expect(await opMode({ action: "start" })).toMatchObject({ ok: true });
    await next("opModes", (m) => m.active.status === "RUNNING");
    received.length = 0;

    expect(await opMode({ action: "init", name: "Drive" })).toMatchObject({
      ok: false,
      error: { code: "bad_state" },
    });
    expect(await opMode({ action: "stop" })).toEqual({ type: "opModeResult", requestId, ok: true });
    expect((await next("opModes", (m) => m.active.status === "STOPPED")).active.name).toBeNull();

    expect(await opMode({ action: "start" })).toMatchObject({ ok: false, error: { code: "bad_state" } });
    expect(await opMode({ action: "init", name: "Nope" })).toMatchObject({
      ok: false,
      error: { code: "unknown_opmode" },
    });
    expect(await opMode({ action: "init", name: "Drive" })).toMatchObject({ ok: true });
    expect((await next("opModes", (m) => m.active.status === "INIT")).active.name).toBe("Drive");
    expect(await opMode({ action: "start" })).toMatchObject({ ok: true });
    await next("opModes", (m) => m.active.status === "RUNNING");

    // A TeleOp does not drive the route.
    received.length = 0;
    const held = await next("telemetry");
    const later = await next("telemetry", (m) => m.seq > held.seq + 4);
    expect(later.pose).toEqual(held.pose);

    expect(await opMode({ action: "stop" })).toMatchObject({ ok: true });
    expect(await opMode({ action: "init", name: "Auto Pursuit" })).toMatchObject({ ok: true });
    expect(await opMode({ action: "start" })).toMatchObject({ ok: true });
    received.length = 0;
    const a = await next("telemetry");
    const b = await next("telemetry", (m) => m.seq > a.seq + 5);
    expect(b.pose).not.toEqual(a.pose);
  });

  describe("gamepad", () => {
    let hold: ReturnType<typeof setInterval> | undefined;
    /** Send the same values every 20 ms, as the app does, after a moment at rest. */
    const holding = (values: Partial<GamepadValues>) => {
      clearInterval(hold);
      send(pad());
      send(pad(values));
      hold = setInterval(() => send(pad(values)), 20);
    };
    afterEach(() => clearInterval(hold));

    const opMode = async (message: { action: "init"; name: string } | { action: "start" | "stop" }) => {
      send({ type: "opMode", requestId: ++requestId, ...message } as ClientMessage);
      expect(await next("opModeResult", (m) => m.requestId === requestId)).toMatchObject({ ok: true });
    };
    const drive = async () => {
      await opMode({ action: "stop" });
      await opMode({ action: "init", name: "Drive" });
      await opMode({ action: "start" });
    };
    const shown = (m: Of<"telemetry">, key = "gamepad1") => m.entries.find((e) => e.key === key)!.value;
    const REST = "L 0.00 0.00 R 0.00 0.00 T 0.00 0.00";
    const stopped = async () => {
      received.length = 0;
      const at = await next("telemetry", (m) => shown(m) === REST);
      const later = await next("telemetry", (m) => m.seq > at.seq + 3);
      expect(later.pose).toEqual(at.pose);
    };

    beforeEach(async () => {
      send({ type: "hello", protocol: 1 });
      expect((await next("hello")).features).toContain("gamepad");
    });

    it("drives the Drive TeleOp in the robot's own frame until released", async () => {
      await drive();
      received.length = 0;
      const start = (await next("telemetry")).pose!;
      holding({ ly: -1, buttons: 1 | (1 << 10) });
      expect(await next("gamepadStatus")).toEqual({ type: "gamepadStatus", id: 1, state: "yours" });
      const moved = await next("telemetry", (m) => Math.hypot(m.pose!.x - start.x, m.pose!.y - start.y) > 100);
      expect(shown(moved)).toBe("L 0.00 -1.00 R 0.00 0.00 T 0.00 0.00 a dpad_up");
      // Up is forward: along the heading.
      const along = Math.atan2(moved.pose!.y - start.y, moved.pose!.x - start.x);
      expect(Math.cos(along - start.heading)).toBeCloseTo(1, 6);

      clearInterval(hold);
      send({ type: "gamepadRelease", id: 1 });
      expect(await next("gamepadStatus")).toMatchObject({ state: "released" });
      await stopped();
    });

    it("strafes right with the left stick and turns clockwise with the right one", async () => {
      await drive();
      received.length = 0;
      const start = (await next("telemetry")).pose!;
      holding({ lx: 1 });
      const strafed = (await next("telemetry", (m) => Math.hypot(m.pose!.x - start.x, m.pose!.y - start.y) > 100)).pose!;
      const along = Math.atan2(strafed.y - start.y, strafed.x - start.x);
      expect(Math.cos(along - (start.heading - Math.PI / 2))).toBeCloseTo(1, 6);
      holding({ rx: 1 });
      const turned = (await next("telemetry", (m) => Math.abs(m.pose!.heading - start.heading) > 0.1)).pose!;
      expect(Math.sin(turned.heading - start.heading)).toBeLessThan(0);
    });

    it("stops by itself when the frames stop", async () => {
      await drive();
      send(pad());
      send(pad({ ly: -1 }));
      expect(await next("gamepadStatus")).toMatchObject({ state: "yours" });
      expect(await next("gamepadStatus")).toMatchObject({ state: "released" });
      await stopped();
    });

    it("lets one app drive a gamepad and stops when that app is cut", async () => {
      await drive();
      const { client, messages } = await connect();
      await vi.waitFor(() => expect(messages.some((m) => m.type === "opModes")).toBe(true));
      client.send(JSON.stringify(pad()));
      const theirs = setInterval(() => client.send(JSON.stringify(pad({ ly: -1 }))), 20);
      try {
        await vi.waitFor(() =>
          expect(messages).toContainEqual({ type: "gamepadStatus", id: 1, state: "yours" }),
        );
        send(pad({ ly: 1 }));
        expect(await next("gamepadStatus")).toMatchObject({ id: 1, state: "taken" });
        send(pad({}, 2));
        expect(await next("gamepadStatus")).toMatchObject({ id: 2, state: "yours" });
        received.length = 0;
        expect(shown(await next("telemetry"))).toContain("-1.00");
      } finally {
        clearInterval(theirs);
        client.terminate();
      }
      await stopped();
      send(pad());
      expect(await next("gamepadStatus", (m) => m.id === 1)).toMatchObject({ state: "yours" });
    });

    it("reaches nothing while no OpMode runs and forgets the values when one stops", async () => {
      await drive();
      holding({ ly: -1 });
      expect(await next("gamepadStatus")).toMatchObject({ state: "yours" });
      await opMode({ action: "stop" });
      expect(await next("gamepadStatus")).toMatchObject({ state: "noOpMode" });
      await stopped();
      clearInterval(hold);
      await opMode({ action: "init", name: "Drive" });
      await opMode({ action: "start" });
      await stopped();
    });

    it("ignores an app that has not said hello", async () => {
      await drive();
      const client = new WebSocket(`ws://127.0.0.1:${server.port}`);
      let answers = 0;
      client.on("message", () => answers++);
      await new Promise((resolve) => client.once("open", resolve));
      client.send(JSON.stringify(pad({ ly: -1 })));
      await stopped();
      expect(answers).toBe(0);
      client.terminate();
    });
  });

  it("answers a malformed frame and a ping", async () => {
    send({ type: "hello", protocol: 1 });
    send("{nope");
    expect(await next("error")).toMatchObject({ code: "bad_message" });
    send({ type: "ping", t: 42 });
    expect(await next("pong")).toEqual({ type: "pong", t: 42 });
  });
});

/** Checks the mock's copy of the robot's rules, with a clock turned by hand. */
describe("the mock's gamepad slots", () => {
  let now: number;
  let active: ActiveOpMode;
  let pads: Record<GamepadId, GamepadValues>;
  let told: string[];
  let slots: GamepadSlots<string>;
  const up = { ...NEUTRAL, ly: -1 };
  const frame = (values: GamepadValues, lag = 0, client = "app") =>
    slots.frame(client, { type: "gamepad", id: 1, t: now - lag, ...values });
  const later = (ms: number) => {
    now += ms;
    slots.watch();
  };
  const drive = (client = "app") => {
    frame(NEUTRAL, 0, client);
    frame(up, 0, client);
    expect(pads[1]).toEqual(up);
  };

  beforeEach(() => {
    now = 50;
    active = { name: "Drive", status: "RUNNING" };
    pads = { 1: NEUTRAL, 2: NEUTRAL };
    told = [];
    slots = new GamepadSlots(
      {
        active: () => active,
        applyGamepad: (id, values) => {
          if (active.status === "STOPPED") return false;
          pads[id] = values;
          return true;
        },
        resetGamepad: (id) => (pads[id] = NEUTRAL),
      },
      (client, id, state) => told.push(`${client} ${id} ${state}`),
      () => now,
    );
  });

  it("stops when lag grows although frames keep coming", () => {
    drive();
    let stopped = 0;
    for (let i = 1; i <= 100; i++) {
      later(20);
      frame(up, i * 5);
      if (!stopped && isNeutral(pads[1])) stopped = i * 20;
    }
    expect(stopped).toBeGreaterThan(1000);
    expect(stopped).toBeLessThan(1200);
    expect(pads[1]).toEqual(NEUTRAL);
    expect(told).toEqual(["app 1 yours", "app 1 released"]);
  });

  it("ignores a burst after a stall until the app lets go, also while another app drives", () => {
    drive();
    later(2000);
    expect(pads[1]).toEqual(NEUTRAL);
    for (let lag = 1980; lag >= 0; lag -= 20) frame(lag % 40 ? NEUTRAL : up, lag);
    expect(pads[1]).toEqual(NEUTRAL);
    drive("other");
    frame(NEUTRAL);
    expect(pads[1]).toEqual(up);
    slots.release("other", 1);
    slots.release("app", 1);
    drive();
    expect(told).toEqual([
      "app 1 yours", "app 1 released", "other 1 yours", "other 1 released", "app 1 yours",
    ]);
  });

  it("applies a late zero, which keeps nothing alive", () => {
    drive();
    later(250);
    frame(NEUTRAL, 2000);
    expect(pads[1]).toEqual(NEUTRAL);
    later(50);
    expect(told).toEqual(["app 1 yours", "app 1 released"]);
  });

  it("wants the controller at rest after each change of the OpMode", () => {
    active = { name: "Drive", status: "INIT" };
    frame(up);
    expect(pads[1]).toEqual(NEUTRAL);
    drive();
    for (const status of ["RUNNING", "STOPPED", "INIT"] as const) {
      active = { name: status === "STOPPED" ? null : "Drive", status };
      slots.watch();
      expect(pads[1]).toEqual(NEUTRAL);
      frame(up);
      frame(NEUTRAL, 500);
      frame(up);
      expect(pads[1]).toEqual(NEUTRAL);
      if (status !== "STOPPED") drive();
    }
  });

  it("allows for clocks that drift apart", () => {
    for (const drift of [-0.0002, 0.0002]) {
      const start = now;
      drive();
      while (now - start < 3 * 3600_000) {
        now += 100;
        frame(up, (now - start) * drift);
        slots.watch();
      }
      expect(pads[1]).toEqual(up);
      slots.release("app", 1);
    }
  });

  it("takes a clock that jumps, stands still or is absurd for late", () => {
    for (const lag of [60_000, -60_000, 1e300, -1e300]) {
      drive();
      frame({ ...up, lx: 1 }, lag);
      expect(pads[1].lx).toBe(0);
      slots.release("app", 1);
    }
    drive();
    const t = now;
    for (let i = 0; i < 30; i++) {
      later(20);
      slots.frame("app", { type: "gamepad", id: 1, t, ...up });
    }
    expect(pads[1]).toEqual(NEUTRAL);
  });
});

/** The app's own code against the mock, over a socket whose way to the robot can be slow. */
describe("the app driving the mock", () => {
  let lag: number;
  let link: RobotConnection;
  let gamepad: BrowserGamepad;
  let axes: number[];
  /** What the OpMode got that was not zero, and the last values it got. */
  let moves: number;
  let latest: GamepadValues;

  class SlowSocket implements Socket {
    onopen: Socket["onopen"] = null;
    onmessage: Socket["onmessage"] = null;
    onclose: Socket["onclose"] = null;
    onerror: Socket["onerror"] = null;
    #ws: WebSocket;
    #last = 0;
    constructor(url: string) {
      this.#ws = new WebSocket(url);
      this.#ws.on("open", () => this.onopen?.({}));
      this.#ws.on("message", (data) => this.onmessage?.({ data: data.toString() }));
      this.#ws.on("close", () => this.onclose?.({}));
      this.#ws.on("error", () => {});
    }
    send(data: string) {
      // In order, as TCP delivers.
      this.#last = Math.max(this.#last, performance.now() + lag);
      setTimeout(() => {
        if (this.#ws.readyState === WebSocket.OPEN) this.#ws.send(data);
      }, this.#last - performance.now());
    }
    close() {
      this.#ws.close();
    }
  }

  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const until = (check: () => void) => vi.waitFor(check, { timeout: 4000, interval: 5 });
  /** The Driver Station's buttons: they reach the robot past the app. */
  const station = (message: { action: "init"; name: string } | { action: "start" | "stop" }) =>
    server.robot.command({ type: "opMode", requestId: 1, ...message } as Extract<ClientMessage, { type: "opMode" }>);

  beforeEach(async () => {
    lag = 0;
    moves = 0;
    latest = NEUTRAL;
    axes = [0, 0, 0, 0];
    const apply = server.robot.applyGamepad.bind(server.robot);
    vi.spyOn(server.robot, "applyGamepad").mockImplementation((id, values) => {
      latest = values;
      if (!isNeutral(values)) moves++;
      return apply(id, values);
    });
    const reset = server.robot.resetGamepad.bind(server.robot);
    vi.spyOn(server.robot, "resetGamepad").mockImplementation((id) => {
      latest = NEUTRAL;
      reset(id);
    });
    station({ action: "stop" });
    station({ action: "init", name: "Drive" });
    link = new RobotConnection((url) => new SlowSocket(url));
    gamepad = new BrowserGamepad(link, {
      now: () => performance.now(),
      every: (ms, run) => {
        const timer = setInterval(run, ms);
        return () => clearInterval(timer);
      },
      getGamepads: () => [{
        index: 0, id: "Pad", mapping: "standard", connected: true, axes,
        buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
      }],
      window: new EventTarget(),
      document: Object.assign(new EventTarget(), { hidden: false, hasFocus: () => true }),
      secure: true,
    });
    link.connect(`ws://127.0.0.1:${server.port}`);
    await until(() => expect(link.opMode.status).toBe("INIT"));
  });

  afterEach(() => {
    gamepad.turnOff();
    link.disconnect();
  });

  const turnOnAndPush = async () => {
    axes[1] = 0;
    gamepad.turnOn(1);
    await until(() => expect(gamepad.state).toBe("on"));
    axes[1] = -1;
    await until(() => expect(latest.ly).toBe(-1));
  };

  it("does not lurch when the Driver Station starts or stops with a stick held", async () => {
    await turnOnAndPush();
    for (const step of [
      { action: "start" }, { action: "stop" }, { action: "init", name: "Drive" }, { action: "start" },
    ] as const) {
      moves = 0;
      expect(station(step)).toMatchObject({ ok: true });
      await sleep(450);
      expect(moves).toBe(0);
      expect(gamepad.state).toBe("centring");
      // Both rules are met by the same rest, so neither waits for the other.
      if (step.action !== "stop") {
        axes[1] = 0;
        await until(() => expect(gamepad.state).toBe("on"));
        axes[1] = -1;
        await until(() => expect(latest.ly).toBe(-1));
      }
    }
  });

  it("takes a stick pushed right after a start with the controller at rest", async () => {
    await turnOnAndPush();
    axes[1] = 0;
    await until(() => expect(latest).toEqual(NEUTRAL));
    link.runOpMode("start");
    await until(() => expect(link.opMode.status).toBe("RUNNING"));
    await until(() => expect(gamepad.state).toBe("on"));
    axes[1] = -1;
    await until(() => expect(latest.ly).toBe(-1));
    expect(gamepad.state).toBe("on");
  });

  it("stops when the way to the robot gets 2 s slower, and drives again after that", async () => {
    station({ action: "start" });
    await until(() => expect(link.opMode.status).toBe("RUNNING"));
    await turnOnAndPush();
    lag = 2000;
    const since = performance.now();
    await until(() => expect(latest).toEqual(NEUTRAL));
    expect(performance.now() - since).toBeLessThan(600);
    await until(() => expect(gamepad.state).toBe("off"));
    expect(gamepad.reason).toBeTruthy();
    lag = 0;
    moves = 0;
    // What was on its way arrives now; none of it moves the robot.
    await sleep(2300);
    expect(moves).toBe(0);
    await turnOnAndPush();
  }, 15_000);

  it("never starts on a link that was 2 s slow from the beginning, and says why", async () => {
    lag = 2000;
    gamepad.turnOn(1);
    axes[1] = -1;
    await until(() => expect(gamepad.state).toBe("off"));
    expect(gamepad.reason).toMatch(/too slow/);
    await sleep(2300);
    expect(moves).toBe(0);
  }, 15_000);
});
