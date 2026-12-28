/*
 * MOD LOG
 * - 2026-12-28 | c160190 | pre-release | savedEdits, showSavedEdits, clearSavedEdits, #saveEdit: persist confirmed patches per robot URL.
 * - 2026-12-28 | 2979949 | pre-release | GamepadListener, features, sendGamepad, releaseGamepad, #apply: add gamepad wire control and lifecycle hooks.
 * - 2026-12-28 | e821358 | pre-release | sendGamepad, probe, #apply: stamp t, gate bufferedAmount, and route probe pongs to gamepad.
 */
/**
 * The link to the robot and everything it has told us. Reconnects with growing
 * delays; on reconnect the config state is replaced and unanswered patches are
 * dropped, so an old edit is never sent twice.
 */
import {
  PROTOCOL_VERSION,
  type ActiveOpMode,
  type ClientMessage,
  type GamepadId,
  type GamepadSlotState,
  type GamepadValues,
  type OpModeEntry,
  type ConfigGroup,
  type Pose,
  type RobotPath,
  type ServerMessage,
  type TelemetryEntry,
  type WireValue,
} from "../protocol/messages";
import { parseServerMessage } from "../protocol/validate";
import { isNeutral } from "./gamepadMap";
import { loadSavedEdits, storeSavedEdits, withConfirmed, type SavedEdit } from "./savedEdits";

export type LinkState =
  | "off" /* the user is not connected */
  | "connecting"
  | "live"
  | "waiting" /* lost; trying again shortly */
  | "mismatch"; /* the robot speaks another protocol */

export type FieldStatus =
  | { kind: "pending"; requestId: number }
  | { kind: "saved" }
  | { kind: "error"; message: string };

/** What the connection needs from a WebSocket, so tests can stand one in. */
export interface Socket {
  send(data: string): void;
  close(): void;
  /** Bytes given to send() that are still waiting to leave. */
  readonly bufferedAmount?: number;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

/** What driving from the browser has to hear at once, not at its next look. */
export interface GamepadListener {
  status(id: GamepadId, state: GamepadSlotState): void;
  /** The active OpMode or its status changed, or this page is about to ask for that. */
  opModeMoved(): void;
  /** The robot is gone, or about to be let go, or another one answers. */
  linkEnded(): void;
  /** The robot answered `probe(t)`. */
  answered(t: number): void;
}

const RETRY_MS = [500, 1000, 2000, 4000, 5000];
const PING_MS = 1000;
/** No answer for this long means the link is dead even if it has not closed. */
const SILENCE_MS = 5000;
const TRAIL_LIMIT = 2000;
/** Millimeters the robot must move before the trail grows. */
const TRAIL_STEP = 12;
/** A jump this far between two poses is a reset, not driving. */
const TRAIL_JUMP = 600;
/** An OpMode command with no answer after this long stops showing as waiting. */
const OPMODE_WAIT_MS = 10_000;
/** A config patch with no answer after this long stops showing as pending. */
const PATCH_WAIT_MS = 10_000;
/** Bytes waiting on a slow link, about 20 gamepad frames, past which a new one would arrive too late. */
const GAMEPAD_WAITING_LIMIT = 2048;

export class RobotConnection {
  state = $state<LinkState>("off");
  latencyMs = $state<number | null>(null);
  server = $state<string>("");
  /** What the robot said it can do beyond the basic protocol. */
  features = $state.raw<string[]>([]);
  /** The last problem worth telling the user about. */
  problem = $state<string | null>(null);

  revision = $state(0);
  groups = $state.raw<ConfigGroup[]>([]);
  values = $state.raw<ReadonlyMap<string, WireValue>>(new Map());
  statuses = $state.raw<ReadonlyMap<string, FieldStatus>>(new Map());
  /** What each value was when it was first seen from this robot, so edits can be shown and undone. */
  initial = $state.raw<ReadonlyMap<string, WireValue>>(new Map());

  /** Edits the robot at this address confirmed; they outlive a drop, a robot restart and a page reload. */
  savedEdits = $state.raw<SavedEdit[]>([]);
  /** False when the browser refused to store them, so they last only as long as this page. */
  savedEditsStored = $state(true);

  /** The robot's OpModes; empty until it sends them, and for robots that never do. */
  opModes = $state.raw<OpModeEntry[]>([]);
  opMode = $state.raw<ActiveOpMode>({ name: null, status: "STOPPED" });
  /** True once the robot has sent its OpModes at all. */
  hasOpModes = $state(false);
  /** An OpMode command is waiting for the robot's answer. */
  opModeBusy = $state(false);
  opModeProblem = $state<string | null>(null);

  pose = $state.raw<Pose | null>(null);
  entries = $state.raw<TelemetryEntry[]>([]);
  /** Where the robot has been; null marks a break after a jump. */
  trail = $state.raw<([number, number] | null)[]>([]);
  paths = $state.raw<RobotPath[]>([]);
  /** When the last telemetry arrived, on this computer's clock. */
  lastTelemetry = $state<number | null>(null);
  /** The last telemetry's number and the robot's own clock, in milliseconds. */
  seq = $state(0);
  timeMs = $state(0);
  /** The number of the last telemetry that carried a pose; a frame without one leaves `pose` as it was. */
  poseSeq = $state(0);

  gamepadListener: GamepadListener | null = null;

  #create: (url: string) => Socket;
  #now: () => number;
  #url = "";
  /** The address `savedEdits` belongs to. */
  #savedUrl = "";
  #socket: Socket | null = null;
  #attempts = 0;
  #retry: ReturnType<typeof setTimeout> | null = null;
  #pinger: ReturnType<typeof setInterval> | null = null;
  /** Since when something sent has had no answer, or null. */
  #unanswered: number | null = null;
  /** The pings the gamepad asked for that have no answer yet. */
  #probes = new Set<number>();
  #requestId = 0;
  #opModeRequest: number | null = null;
  #opModeTimer: ReturnType<typeof setTimeout> | null = null;
  #patchTimers = new Map<string, ReturnType<typeof setTimeout>>();
  #reconnecting = false;
  #pendingTelemetry: (ServerMessage & { type: "telemetry" }) | null = null;
  #rafId: number | null = null;

  constructor(
    create: (url: string) => Socket = (url) =>
      new WebSocket(url) as unknown as Socket,
    now: () => number = () => performance.now(),
  ) {
    this.#create = create;
    this.#now = now;
  }

  connect(url: string): void {
    this.disconnect();
    if (url !== this.#url) {
      this.#forgetRobot();
      this.savedEditsStored = true;
    }
    this.#url = url;
    if (this.savedEditsStored) this.#loadSavedEdits(url);
    this.#attempts = 0;
    this.#reconnecting = false;
    this.problem = null;
    this.#open();
  }

  disconnect(): void {
    if (this.state === "live") this.gamepadListener?.linkEnded();
    this.#clearTimers();
    this.#dropSocket();
    this.#dropPending();
    this.state = "off";
    this.latencyMs = null;
  }

  /** Ask the robot to change a value. Returns false if it could not be sent. */
  patch(id: string, value: Exclude<WireValue, null>): boolean {
    if (this.state !== "live") return false;
    const requestId = ++this.#requestId;
    this.#setStatus(id, { kind: "pending", requestId });
    const prevTimer = this.#patchTimers.get(id);
    if (prevTimer) clearTimeout(prevTimer);
    this.#patchTimers.set(
      id,
      setTimeout(() => {
        this.#patchTimers.delete(id);
        const cur = this.statuses.get(id);
        if (cur?.kind === "pending" && cur.requestId === requestId) {
          this.#setStatus(id, { kind: "error", message: "No answer from the robot." });
        }
      }, PATCH_WAIT_MS),
    );
    this.#send({
      type: "patchConfig",
      requestId,
      revision: this.revision,
      id,
      value,
    });
    return true;
  }

  /** Before the first connect, show what was saved for the address that would be used. */
  showSavedEdits(url: string): void {
    if (this.#url === "") this.#loadSavedEdits(url);
  }

  clearSavedEdits(): void {
    this.#storeSavedEdits([]);
  }

  /** Choose and initialise an OpMode, start the initialised one, or stop the running one. */
  runOpMode(action: "init" | "start" | "stop", name?: string): boolean {
    if (this.state !== "live") return false;
    if (action !== "stop" && this.opModeBusy) return false;
    // Before the command, so a held stick does not carry into what it starts.
    this.gamepadListener?.opModeMoved();
    if (this.#opModeTimer) clearTimeout(this.#opModeTimer);
    const requestId = ++this.#requestId;
    this.#opModeRequest = requestId;
    this.opModeBusy = true;
    this.opModeProblem = null;
    this.#opModeTimer = setTimeout(() => this.#opModeDone(requestId), OPMODE_WAIT_MS);
    this.#send(
      action === "init"
        ? { type: "opMode", requestId, action, name: name ?? "" }
        : { type: "opMode", requestId, action },
    );
    return true;
  }

  /** True if the robot takes gamepad values from an app. */
  get hasGamepad(): boolean {
    return this.features.includes("gamepad");
  }

  /** Returns false if the values were not sent. On a slow link only zeros still go out. */
  sendGamepad(id: GamepadId, values: GamepadValues): boolean {
    if (this.state !== "live" || !this.hasGamepad) return false;
    const waiting = this.#socket?.bufferedAmount ?? 0;
    if (waiting > GAMEPAD_WAITING_LIMIT && !isNeutral(values)) return false;
    this.#send({ type: "gamepad", id, t: this.#now(), ...values });
    // Sending may have found the connection lost.
    return this.#socket !== null;
  }

  releaseGamepad(id: GamepadId): void {
    if (this.state === "live" && this.hasGamepad) this.#send({ type: "gamepadRelease", id });
  }

  /**
   * Ask the robot for an answer, for the gamepad's own view of the link. It handles
   * what this page sends in order, so the answer waits behind every frame before it.
   * Neither the shown latency nor the check for a dead link takes part in this.
   */
  probe(t: number): void {
    if (this.state !== "live") return;
    this.#probes.add(t);
    this.#send({ type: "ping", t });
  }

  #opModeDone(requestId: number): void {
    if (this.#opModeRequest !== requestId) return;
    this.#opModeRequest = null;
    this.opModeBusy = false;
    if (this.#opModeTimer) clearTimeout(this.#opModeTimer);
    this.#opModeTimer = null;
  }

  /** Show why a value was not sent. */
  reject(id: string, message: string): void {
    this.#setStatus(id, { kind: "error", message });
  }

  clearStatus(id: string): void {
    if (!this.statuses.has(id)) return;
    const next = new Map(this.statuses);
    next.delete(id);
    this.statuses = next;
  }

  clearTrail(): void {
    this.trail = [];
  }

  #open(): void {
    this.state = "connecting";
    let socket: Socket;
    try {
      socket = this.#create(this.#url);
    } catch {
      this.problem = "That address cannot be opened.";
      this.state = "off";
      return;
    }
    this.#socket = socket;
    this.#unanswered = this.#now();
    socket.onopen = () => this.#send({ type: "hello", protocol: PROTOCOL_VERSION });
    socket.onmessage = (event) => {
      if (typeof event.data === "string") this.#receive(event.data);
    };
    socket.onclose = () => this.#lost();
    socket.onerror = () => {};
    // Also covers an attempt that never opens.
    this.#pinger = setInterval(() => this.#ping(), PING_MS);
  }

  #ping(): void {
    const now = this.#now();
    // Measured from a ping that went out, not from the last message: a hidden
    // tab runs this timer once a minute, and an idle robot only answers pings.
    if (this.#unanswered !== null && now - this.#unanswered > SILENCE_MS) {
      this.#lost();
      return;
    }
    if (this.state !== "live") return;
    this.#unanswered ??= now;
    this.#send({ type: "ping", t: now });
  }

  #lost(): void {
    if (this.state === "off" || this.state === "mismatch") return;
    this.#clearTimers();
    this.#dropSocket();
    this.#dropPending();
    this.state = "waiting";
    this.latencyMs = null;
    this.gamepadListener?.linkEnded();
    const delay = RETRY_MS[Math.min(this.#attempts, RETRY_MS.length - 1)];
    this.#attempts++;
    this.#reconnecting = true;
    this.#retry = setTimeout(() => this.#open(), delay);
  }

  #send(message: ClientMessage): void {
    try {
      this.#socket?.send(JSON.stringify(message));
    } catch {
      this.#lost();
    }
  }

  #receive(text: string): void {
    const parsed = parseServerMessage(text);
    if (!parsed.ok) return;
    this.#unanswered = null;
    this.#apply(parsed.message);
  }

  #apply(message: ServerMessage): void {
    switch (message.type) {
      case "hello":
        if (message.protocol !== PROTOCOL_VERSION) {
          this.#mismatch(
            `The robot speaks protocol ${message.protocol}, this app ${PROTOCOL_VERSION}.`,
          );
          return;
        }
        this.gamepadListener?.linkEnded();
        this.#attempts = 0;
        this.#forgetRobot(this.#reconnecting);
        this.#reconnecting = false;
        this.features = message.features ?? [];
        this.server = `${message.server} ${message.version}`;
        this.state = "live";
        this.problem = null;
        this.#send({ type: "ping", t: this.#now() });
        break;
      case "pong":
        if (this.#probes.delete(message.t)) {
          this.gamepadListener?.answered(message.t);
          break;
        }
        this.latencyMs = Math.max(0, Math.round(this.#now() - message.t));
        break;
      case "configSchema":
        this.revision = message.revision;
        this.groups = message.groups;
        this.values = new Map(
          message.groups.flatMap((group) =>
            group.fields.map((field): [string, WireValue] => [field.id, field.value]),
          ),
        );
        {
          const first = new Map(this.initial);
          for (const [id, value] of this.values) if (!first.has(id)) first.set(id, value);
          this.initial = first;
        }
        // Keep what is still about a listed field, or still unanswered.
        this.statuses = new Map(
          [...this.statuses].filter(
            ([id, status]) => status.kind === "pending" || this.values.has(id),
          ),
        );
        break;
      case "configValues": {
        if (message.revision !== this.revision) return;
        const next = new Map(this.values);
        for (const { id, value } of message.values) next.set(id, value);
        this.values = next;
        break;
      }
      case "patchResult": {
        const status = this.statuses.get(message.id);
        // A newer edit of the same field is still waiting; keep showing that.
        const latest =
          status?.kind === "pending" && status.requestId === message.requestId;
        if (latest) {
          const t = this.#patchTimers.get(message.id);
          if (t) {
            clearTimeout(t);
            this.#patchTimers.delete(message.id);
          }
        }
        if (message.ok) {
          this.values = new Map(this.values).set(message.id, message.value);
          this.#saveEdit(message.id, message.value);
          if (latest) this.#setStatus(message.id, { kind: "saved" });
        } else if (latest) {
          this.#setStatus(message.id, {
            kind: "error",
            message: message.error.message,
          });
        }
        break;
      }
      case "telemetry":
        this.#scheduleTelemetry(message);
        break;
      case "path":
        this.paths = message.paths;
        break;
      case "opModes":
        this.hasOpModes = true;
        this.opModes = message.opModes;
        {
          const { name, status } = this.opMode;
          this.opMode = message.active;
          if (name !== message.active.name || status !== message.active.status) {
            this.gamepadListener?.opModeMoved();
          }
        }
        break;
      case "gamepadStatus":
        this.gamepadListener?.status(message.id, message.state);
        break;
      case "opModeResult":
        if (message.requestId !== this.#opModeRequest) break;
        if (!message.ok) this.opModeProblem = message.error.message;
        this.#opModeDone(message.requestId);
        break;
      case "error":
        if (message.code === "protocol_mismatch") this.#mismatch(message.message);
        else this.problem = message.message;
        break;
    }
  }

  #scheduleTelemetry(message: ServerMessage & { type: "telemetry" }): void {
    this.#pendingTelemetry = message;
    if (typeof requestAnimationFrame !== "function") {
      this.#flushTelemetry();
      return;
    }
    if (this.#rafId === null) {
      this.#rafId = requestAnimationFrame(() => {
        this.#rafId = null;
        this.#flushTelemetry();
      });
    }
  }

  #flushTelemetry(): void {
    const message = this.#pendingTelemetry;
    if (!message) return;
    this.#pendingTelemetry = null;
    this.lastTelemetry = this.#now();
    this.timeMs = message.timeMs;
    this.seq = message.seq;
    this.entries = message.entries;
    if (message.pose) {
      this.poseSeq = message.seq;
      this.#move(message.pose);
    }
  }

  #move(pose: Pose): void {
    this.pose = pose;
    const last = this.trail.at(-1);
    const moved = last ? Math.hypot(pose.x - last[0], pose.y - last[1]) : null;
    if (moved !== null && moved < TRAIL_STEP) return;
    const kept = this.trail.slice(2 - TRAIL_LIMIT);
    if (moved !== null && moved > TRAIL_JUMP) kept.push(null);
    this.trail = [...kept, [pose.x, pose.y]];
  }

  #mismatch(message: string): void {
    this.#clearTimers();
    this.#dropSocket();
    this.state = "mismatch";
    this.gamepadListener?.linkEnded();
    this.problem = message;
  }

  #loadSavedEdits(url: string): void {
    this.#savedUrl = url;
    this.savedEdits = loadSavedEdits(url);
  }

  #saveEdit(id: string, value: WireValue): void {
    const group = this.groups.find((g) => g.fields.some((f) => f.id === id));
    const field = group?.fields.find((f) => f.id === id);
    const first = this.initial.get(id);
    if (!group || !field || first === undefined) return;
    // Another tab may have saved edits for the same robot since.
    const edits = this.savedEditsStored ? loadSavedEdits(this.#savedUrl) : this.savedEdits;
    this.#storeSavedEdits(withConfirmed(edits, group, field, first, value, Date.now()));
  }

  #storeSavedEdits(edits: SavedEdit[]): void {
    this.savedEdits = edits;
    this.savedEditsStored = storeSavedEdits(this.#savedUrl, edits);
  }

  #setStatus(id: string, status: FieldStatus): void {
    this.statuses = new Map(this.statuses).set(id, status);
  }

  #dropPending(): void {
    if (this.#opModeRequest !== null) this.#opModeDone(this.#opModeRequest);
    this.statuses = new Map(
      [...this.statuses].map(([id, status]): [string, FieldStatus] => [
        id,
        status.kind === "pending"
          ? { kind: "error", message: "Not confirmed: the connection was lost." }
          : status,
      ]),
    );
  }

  /** A new robot, or the same one restarted: nothing old still holds (except initial baseline across brief drops). */
  #forgetRobot(preserveInitial = false): void {
    this.revision = 0;
    this.groups = [];
    this.values = new Map();
    this.statuses = new Map();
    if (!preserveInitial) this.initial = new Map();
    this.hasOpModes = false;
    this.opModes = [];
    this.opMode = { name: null, status: "STOPPED" };
    this.opModeProblem = null;
    if (this.#opModeRequest !== null) this.#opModeDone(this.#opModeRequest);
    this.pose = null;
    this.entries = [];
    this.paths = [];
    this.lastTelemetry = null;
    this.seq = 0;
    this.timeMs = 0;
    this.poseSeq = 0;
    this.server = "";
    this.features = [];
  }

  #dropSocket(): void {
    const socket = this.#socket;
    this.#socket = null;
    this.#probes.clear();
    if (!socket) return;
    socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
    socket.close();
  }

  #clearTimers(): void {
    if (this.#retry) clearTimeout(this.#retry);
    if (this.#pinger) clearInterval(this.#pinger);
    for (const timer of this.#patchTimers.values()) clearTimeout(timer);
    this.#patchTimers.clear();
    if (this.#rafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this.#rafId);
      this.#rafId = null;
    }
    this.#pendingTelemetry = null;
    this.#retry = this.#pinger = null;
  }
}
