/**
 * Mock robot server: protocol 1 on localhost:8030. Run with `npm run mock`.
 * Pass a port as the first argument to use another one.
 */
import { pathToFileURL } from "node:url";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import {
  DEFAULT_PORT,
  PROTOCOL_VERSION,
  type ServerMessage,
  type WireValue,
} from "../src/protocol/messages";
import { parseClientMessage } from "../src/protocol/validate";
import { MockRobot } from "./robot";
import { GamepadSlots } from "./slots";

const TELEMETRY_MS = 50;
const CONFIG_MS = 250;
const WATCHDOG_MS = 50;
const MAX_FRAME_BYTES = 64 * 1024;

export interface MockServer {
  port: number;
  robot: MockRobot;
  close(): Promise<void>;
}

function isLocalOrigin(origin: string | undefined): boolean {
  if (!origin) return true; // non-browser clients (e.g. CLI tests)
  try {
    const parsed = new URL(origin);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname === "[::1]")
    );
  } catch {
    return false;
  }
}

export function startMockServer(port = DEFAULT_PORT): Promise<MockServer> {
  const robot = new MockRobot();
  // Loopback only: the mock is for the computer it runs on.
  const server = new WebSocketServer({
    host: "127.0.0.1",
    port,
    maxPayload: MAX_FRAME_BYTES,
    verifyClient: (info: { origin: string }) => isLocalOrigin(info.origin),
  });
  const ready = new Set<WebSocket>();
  let sentRevision = robot.revision;
  let sentValues = robot.values();

  const send = (socket: WebSocket, message: ServerMessage) => {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(message));
    }
  };
  const broadcast = (message: ServerMessage) => {
    for (const socket of ready) send(socket, message);
  };
  const schema = (): ServerMessage => ({
    type: "configSchema",
    revision: robot.revision,
    groups: robot.schema(),
  });

  /** Tell clients what changed, whether a patch or the robot changed it. */
  const publishConfig = () => {
    const values = robot.values();
    if (robot.revision !== sentRevision) {
      broadcast(schema());
    } else {
      const changed: { id: string; value: WireValue }[] = [];
      for (const [id, value] of values) {
        if (sentValues.get(id) !== value) changed.push({ id, value });
      }
      if (changed.length > 0) {
        broadcast({ type: "configValues", revision: robot.revision, values: changed });
      }
    }
    sentRevision = robot.revision;
    sentValues = values;
    if (robot.takePathsChanged()) {
      broadcast({ type: "path", paths: robot.paths() });
    }
    if (robot.takeOpModesChanged()) broadcast(opModes());
  };
  const opModes = (): ServerMessage => ({
    type: "opModes",
    opModes: robot.opModes(),
    active: robot.active(),
  });

  const gamepads = new GamepadSlots<WebSocket>(robot, (socket, id, state) =>
    send(socket, { type: "gamepadStatus", id, state }),
  );
  const watchdog = setInterval(() => gamepads.watch(), WATCHDOG_MS);
  const forget = (socket: WebSocket) => {
    ready.delete(socket);
    gamepads.remove(socket);
  };

  const receive = (socket: WebSocket, data: RawData, binary: boolean) => {
    const parsed = binary
      ? { ok: false as const, error: "text frames only" }
      : parseClientMessage(data.toString());
    if (!parsed.ok) {
      send(socket, { type: "error", code: "bad_message", message: parsed.error });
      return;
    }
    const message = parsed.message;
    if (message.type === "hello") {
      if (message.protocol !== PROTOCOL_VERSION) {
        send(socket, {
          type: "error",
          code: "protocol_mismatch",
          message: `The robot speaks protocol ${PROTOCOL_VERSION}.`,
        });
        socket.close();
        return;
      }
      send(socket, {
        type: "hello",
        protocol: PROTOCOL_VERSION,
        server: "kodivisualizer-mock",
        version: "0.1.0",
        features: ["gamepad"],
      });
      // Settle pending changes first, so the schema and later diffs agree.
      publishConfig();
      ready.add(socket);
      send(socket, schema());
      send(socket, { type: "path", paths: robot.paths() });
      send(socket, opModes());
      return;
    }
    if (!ready.has(socket)) return;
    if (message.type === "ping") {
      send(socket, { type: "pong", t: message.t });
      return;
    }
    if (message.type === "opMode") {
      send(socket, robot.command(message));
      gamepads.opModeMoved();
      publishConfig();
      return;
    }
    if (message.type === "gamepad") return gamepads.frame(socket, message);
    if (message.type === "gamepadRelease") return gamepads.release(socket, message.id);
    send(socket, robot.patch(message));
    publishConfig();
  };

  server.on("connection", (socket) => {
    socket.on("message", (data, binary) => receive(socket, data, binary));
    socket.on("close", () => forget(socket));
    socket.on("error", () => forget(socket));
  });

  let last = performance.now();
  const driving = setInterval(() => {
    const now = performance.now();
    robot.step(now - last);
    last = now;
    broadcast(robot.telemetry());
  }, TELEMETRY_MS);
  const configuring = setInterval(publishConfig, CONFIG_MS);

  const close = () =>
    new Promise<void>((resolve) => {
      clearInterval(driving);
      clearInterval(configuring);
      clearInterval(watchdog);
      for (const socket of server.clients) socket.terminate();
      server.close(() => resolve());
    });

  return new Promise((resolve, reject) => {
    server.once("error", (error) => {
      void close();
      reject(error);
    });
    server.once("listening", () => {
      const address = server.address() as { port: number };
      resolve({ port: address.port, robot, close });
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startMockServer(Number(process.argv[2]) || DEFAULT_PORT).then(
    ({ port }) => console.log(`Mock robot on ws://localhost:${port}`),
    (error: Error) => {
      console.error(`Could not start the mock robot: ${error.message}`);
      process.exitCode = 1;
    },
  );
}
