import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { startMockServer, type MockServer } from "../mock/server";
import type { ClientMessage, ServerMessage } from "../src/protocol/messages";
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

  it("answers a malformed frame and a ping", async () => {
    send({ type: "hello", protocol: 1 });
    send("{nope");
    expect(await next("error")).toMatchObject({ code: "bad_message" });
    send({ type: "ping", t: 42 });
    expect(await next("pong")).toEqual({ type: "pong", t: 42 });
  });
});
