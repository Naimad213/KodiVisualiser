import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { startMockServer, type MockServer } from "../mock/server";
import type { ClientMessage, GamepadId, GamepadValues, ServerMessage } from "../src/protocol/messages";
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
  type: "gamepad", id, lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0, buttons: 0, ...values,
});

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

  it("drives its route with the follower and obeys its tuning values", async () => {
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
    expect(first.opModes.map((o) => o.name)).toEqual(["Auto Pursuit", "Drive", "Pursuit Tuner"]);
    expect(first.active).toEqual({ name: "Auto Pursuit", status: "RUNNING" });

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
    /** Send the same values every 20 ms, as the app does. */
    const holding = (values: Partial<GamepadValues>) => {
      clearInterval(hold);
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
      send(pad({ ly: -1 }));
      expect(await next("gamepadStatus")).toMatchObject({ state: "yours" });
      expect(await next("gamepadStatus")).toMatchObject({ state: "released" });
      await stopped();
    });

    it("lets one app drive a gamepad and stops when that app is cut", async () => {
      await drive();
      const { client, messages } = await connect();
      await vi.waitFor(() => expect(messages.some((m) => m.type === "opModes")).toBe(true));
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
