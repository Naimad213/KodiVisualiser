/*
 * MOD LOG
 * - 2026-12-28 | c160190 | pre-release | savedEdits, showSavedEdits, clearSavedEdits, #saveEdit: persist confirmed patches per robot URL.
 * - 2026-12-28 | 2979949 | pre-release | GamepadListener, features, sendGamepad, releaseGamepad, #apply: add gamepad wire control and lifecycle hooks.
 * - 2026-12-28 | e821358 | pre-release | sendGamepad, probe, #apply: stamp t, gate bufferedAmount, and route probe pongs to gamepad.
 * - 2027-01-01 | pre-release | pre-release | currentValues, resetEdits, clearSavedEdits, patch, #saveEdit, #saveRobotValues, #clearTimers: one list of user and robot changes, stored at most once a second, with the value before the first edit as its start.
 * - 2027-01-01 | pre-release | pre-release | setupJava, #seen, #unreadable, opModesLate, opModeBusy, opModeStoppedItself, #scheduleTelemetry: finished Java with the last numbers seen, a word about messages that cannot be read or do not come, commands that wait for their status, and telemetry in a hidden tab.
 * - 2027-01-01 | pre-release | pre-release | #moved, #valuesMoved, #starts, editOf, saveNow, #saveRobotValues: read a value back at 0 or at its first as a restart only when it came with a new list, and move the start of an edit from before the first Init.
 * - 2027-01-01 | pre-release | pre-release | #ran, #valuesMoved, #mark, #saveEdit, #before: one notion of whether setConstants() has run since the last restart, which replaces #starts.
 * - 2027-01-01 | pre-release | pre-release | #patched, #saveEdit, configSchema, #valuesMoved, #saveRobotValues: persist and prune pre-Init browser patches for setConstantsRan.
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
  type OpModeStatus,
  type ConfigGroup,
  type Pose,
  type RobotPath,
  type ServerMessage,
  type TelemetryEntry,
  type WireValue,
} from "../protocol/messages";
import { parseServerMessage } from "../protocol/validate";
import { isNeutral } from "./gamepadMap";
import { isKodiConfig, setConstantsJava } from "./changes";
import {
  callArguments,
  currentValues,
  firstValue,
  loadSaved,
  loadedAgain,
  prunePatched,
  setConstantsRan,
  startAfterInit,
  storeSavedEdits,
  withConfirmed,
  withPatched,
  withRobotValues,
  withSeen,
  type Patched,
  type SavedEdit,
  type Seen,
} from "./savedEdits";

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
/** An OpMode command not answered and carried out after this long stops showing as waiting. */
const OPMODE_WAIT_MS = 10_000;
/** A live robot that has not sent its OpModes after this long has a problem. */
const OPMODES_LATE_MS = 3000;
/** The statuses that end the wait for a command. An OpMode may end instead of starting. */
const OPMODE_DONE: Record<"init" | "start" | "stop", readonly OpModeStatus[]> = {
  init: ["INIT", "RUNNING"],
  start: ["RUNNING", "STOPPED"],
  stop: ["STOPPED"],
};
/** A config patch with no answer after this long stops showing as pending. */
const PATCH_WAIT_MS = 10_000;
/** Values the robot changes itself arrive four times a second; they are stored no more often than this. */
const ROBOT_VALUES_MS = 1000;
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
  /**
   * What each value was when it was first seen from this robot, or just before the
   * user's first edit of it, so edits can be shown and undone.
   */
  initial = $state.raw<ReadonlyMap<string, WireValue>>(new Map());

  /**
   * Edits the robot at this address confirmed, and values its own code changed
   * (marked `byRobot`); they outlive a drop, a robot restart and a page reload.
   */
  savedEdits = $state.raw<SavedEdit[]>([]);
  /**
   * What changed since the robot sent its list after the hello. Only that list can mean a restart.
   * A 0 in KodiConfig is not in it before setConstants() has run.
   */
  #moved = $state.raw<ReadonlySet<string>>(new Set());
  /** The KodiConfig classes whose setConstants() has run since the last restart, by id. */
  #ran = new Set<string>();
  /** The rows of the Config tab's card, live and offline. */
  currentValues = $derived(
    currentValues(this.savedEdits, this.groups, this.initial, this.values, this.#moved),
  );
  /** The user's own edits of fields that are listed now with the same type. */
  #userEdits = $derived.by(() => {
    const types = new Map(this.groups.flatMap((g) => g.fields.map((f) => [f.id, f.type])));
    return new Map(
      this.savedEdits.filter((e) => !e.byRobot && types.get(e.id) === e.type).map((e) => [e.id, e]),
    );
  });
  #seen = $state.raw<Seen>({});
  #patched: Patched = {};
  /** Those rows as Java to paste into `setConstants()`; empty without any. */
  setupJava = $derived(
    setConstantsJava(
      this.currentValues, this.values, this.#seen, this.state === "live" && this.groups.length > 0,
    ),
  );
  /** False when the browser refused to store them, so they last only as long as this page. */
  savedEditsStored = $state(true);

  /** The robot's OpModes; empty until it sends them, and for robots that never do. */
  opModes = $state.raw<OpModeEntry[]>([]);
  opMode = $state.raw<ActiveOpMode>({ name: null, status: "STOPPED" });
  /** True once the robot has sent its OpModes at all. */
  hasOpModes = $state(false);
  /** The robot is live but has not sent them for a while. */
  opModesLate = $state(false);
  /** An OpMode command is waiting for the robot's answer, and then for the status it asked for. */
  opModeBusy = $state(false);
  opModeProblem = $state<string | null>(null);
  /** The OpMode ended without this app asking for it, until the next command. */
  opModeStoppedItself = $state(false);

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
  /** The command that is waiting. `reached`: the robot was at a status that ends the wait. */
  #opModeRequest: { id: number; done: readonly OpModeStatus[]; reached: boolean; answered: boolean } | null = null;
  /** When this app last asked for a stop that has not happened yet. */
  #stopAsked: number | null = null;
  #opModesTimer: ReturnType<typeof setTimeout> | null = null;
  /** What could not be read from this robot and was already told. */
  #unreadable = new Set<string>();
  #opModeTimer: ReturnType<typeof setTimeout> | null = null;
  #patchTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** What the field held when each unanswered patch was made, and its row if the robot changed it. */
  #before = new Map<
    number,
    { id: string; sent: WireValue; value: WireValue | undefined; row: SavedEdit | undefined }
  >();
  /** Runs while values the robot changed wait to be stored. */
  #robotValuesTimer: ReturnType<typeof setTimeout> | null = null;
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
    // Now, because the new value may arrive before the robot's answer does.
    this.#before.set(requestId, { id, sent: value, value: this.values.get(id), row: this.#robotRow(id) });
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

  /** Forget all rows saved for this robot, and count changes from the values it has now. */
  clearSavedEdits(): void {
    this.initial = new Map(this.values);
    this.#storeSavedEdits([]);
  }

  /** Ask the robot to take back every user edit. What it changed itself is never sent. */
  resetEdits(): void {
    for (const { id, first } of this.#userEdits.values()) if (first !== null) this.patch(id, first);
  }

  /** The user's own saved edit of a field that is listed with the same type. Its `first` is what undoes it. */
  editOf(id: string): SavedEdit | undefined {
    return this.#userEdits.get(id);
  }

  /** Store what is still waiting, for when the page is left. */
  saveNow(): void {
    this.#saveRobotValues();
  }

  /** Choose and initialise an OpMode, start the initialised one, or stop the running one. */
  runOpMode(action: "init" | "start" | "stop", name?: string): boolean {
    if (this.state !== "live") return false;
    if (action !== "stop" && this.opModeBusy) return false;
    // Before the command, so a held stick does not carry into what it starts.
    this.gamepadListener?.opModeMoved();
    if (this.#opModeTimer) clearTimeout(this.#opModeTimer);
    const requestId = ++this.#requestId;
    this.#opModeRequest = { id: requestId, done: OPMODE_DONE[action], reached: false, answered: false };
    this.opModeBusy = true;
    this.opModeProblem = null;
    this.opModeStoppedItself = false;
    this.#stopAsked = action === "stop" ? this.#now() : null;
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
    if (this.#opModeRequest?.id !== requestId) return;
    this.#opModeRequest = null;
    this.opModeBusy = false;
    if (this.#opModeTimer) clearTimeout(this.#opModeTimer);
    this.#opModeTimer = null;
  }

  /** The robot is at the status it says, so a command may be done, or the OpMode may have ended by itself. */
  #opModeMovedFrom(before: OpModeStatus): void {
    const { status } = this.opMode;
    const request = this.#opModeRequest;
    if (request?.done.includes(status)) {
      request.reached = true;
      if (request.answered) this.#opModeDone(request.id);
    }
    if (before === status) return;
    if (before === "STOPPED") {
      // Another run, so a stop asked for long ago was not about this one.
      if (this.#stopAsked !== null && this.#now() - this.#stopAsked > OPMODE_WAIT_MS) this.#stopAsked = null;
    } else if (status === "STOPPED") {
      this.opModeStoppedItself = this.#stopAsked === null;
      this.#stopAsked = null;
    }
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
    if (!parsed.ok) return this.#cannotRead(parsed.type, parsed.error);
    this.#unanswered = null;
    this.#apply(parsed.message);
  }

  /** Say it once: telemetry would repeat it many times a second. */
  #cannotRead(type: string | undefined, error: string): void {
    // The place in a list may differ from message to message.
    const key = `${type} ${error.replace(/\[\d+\]/g, "[]")}`;
    if (this.#unreadable.has(key)) return;
    this.#unreadable.add(key);
    const text = `The app could not read a message from the robot${type ? ` (${type})` : ""}: ${error}`;
    console.warn(text);
    this.problem ??= text;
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
        this.#stopWaitingForOpModes();
        this.#opModesTimer = setTimeout(() => (this.opModesLate = true), OPMODES_LATE_MS);
        this.#send({ type: "ping", t: this.#now() });
        break;
      case "pong":
        if (this.#probes.delete(message.t)) {
          this.gamepadListener?.answered(message.t);
          break;
        }
        this.latencyMs = Math.max(0, Math.round(this.#now() - message.t));
        break;
      case "configSchema": {
        const before = this.values;
        this.revision = message.revision;
        this.groups = message.groups;
        this.values = new Map(
          message.groups.flatMap((group) =>
            group.fields.map((field): [string, WireValue] => [field.id, field.value]),
          ),
        );
        {
          const first = new Map(this.initial);
          // After a page reload the saved edit still knows where the field started.
          for (const field of message.groups.flatMap((group) => group.fields)) {
            if (first.has(field.id)) continue;
            const saved = this.savedEdits.find((edit) => edit.id === field.id && edit.type === field.type);
            first.set(field.id, saved ? saved.first : field.value);
          }
          this.initial = first;
        }
        this.#prunePatched();
        // Empty after a hello, so nothing in that list counts as a change.
        this.#valuesMoved(before, [...before.keys()].filter((id) => this.values.has(id)));
        // Keep what is still about a listed field, or still unanswered.
        this.statuses = new Map(
          [...this.statuses].filter(
            ([id, status]) => status.kind === "pending" || this.values.has(id),
          ),
        );
        break;
      }
      case "configValues": {
        if (message.revision !== this.revision) return;
        const before = this.values;
        const next = new Map(before);
        for (const { id, value } of message.values) next.set(id, value);
        this.values = next;
        this.#valuesMoved(before, message.values.map(({ id }) => id));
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
          this.#mark([message.id]);
          this.#saveEdit(message.id, message.value, message.requestId);
          if (latest) this.#setStatus(message.id, { kind: "saved" });
        } else if (latest) {
          this.#setStatus(message.id, {
            kind: "error",
            message: message.error.message,
          });
        }
        this.#before.delete(message.requestId);
        this.#robotValuesMoved();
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
        this.#stopWaitingForOpModes();
        this.opModes = message.opModes;
        {
          const { name, status } = this.opMode;
          this.opMode = message.active;
          if (name !== message.active.name || status !== message.active.status) {
            this.gamepadListener?.opModeMoved();
          }
          this.#opModeMovedFrom(status);
        }
        break;
      case "gamepadStatus":
        this.gamepadListener?.status(message.id, message.state);
        break;
      case "opModeResult":
        {
          const request = this.#opModeRequest;
          if (message.requestId !== request?.id) break;
          if (!message.ok) {
            this.opModeProblem = message.error.message;
            this.#stopAsked = null;
          }
          // Without a Driver Station the robot gets there about half a second later.
          request.answered = true;
          if (!message.ok || request.reached || request.done.includes(this.opMode.status)) {
            this.#opModeDone(request.id);
          }
        }
        break;
      case "error":
        if (message.code === "protocol_mismatch") this.#mismatch(message.message);
        else this.problem = message.message;
        break;
    }
  }

  #scheduleTelemetry(message: ServerMessage & { type: "telemetry" }): void {
    this.#pendingTelemetry = message;
    // A hidden tab gets no animation frames, but a recording goes on.
    const hidden = typeof document !== "undefined" && document.hidden;
    if (hidden || typeof requestAnimationFrame !== "function") {
      this.#cancelFrame();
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

  #cancelFrame(): void {
    if (this.#rafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this.#rafId);
      this.#rafId = null;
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
    this.#dropPending();
    this.state = "mismatch";
    this.gamepadListener?.linkEnded();
    this.problem = message;
  }

  #loadSavedEdits(url: string): void {
    this.#savedUrl = url;
    ({ edits: this.savedEdits, seen: this.#seen, patched: this.#patched } = loadSaved(url));
  }

  /** What is saved for this robot now: another tab may have saved something since. */
  #saved(): { edits: SavedEdit[]; seen: Seen; patched: Patched } {
    return this.savedEditsStored
      ? loadSaved(this.#savedUrl)
      : { edits: this.savedEdits, seen: this.#seen, patched: this.#patched };
  }

  #saveEdit(id: string, value: WireValue, requestId: number): void {
    const group = this.groups.find((g) => g.fields.some((f) => f.id === id));
    const field = group?.fields.find((f) => f.id === id);
    const asked = this.#before.get(requestId);
    // Null is a value too.
    const before = asked?.value === undefined ? this.initial.get(id) : asked.value;
    if (!group || !field || before === undefined) return;
    const saved = this.#saved();
    const old = saved.edits;
    const first = firstValue(old, field, before);
    const row = asked?.row;
    const edits = withConfirmed(old, group, field, before, value, Date.now(), {
      ...(isKodiConfig(group.id) && !this.#ran.has(group.id) && first === 0 ? { beforeInit: true } : {}),
      ...(row ? { robots: { first: row.first, value: row.value } } : {}),
    });
    const back = edits.find((edit) => edit.id === id && edit.byRobot);
    this.initial = new Map(this.initial).set(id, back ? back.first : first);
    // It was only remembered before the edit, so it is again.
    if (back && back.value !== value) this.#moved = new Set([...this.#moved].filter((other) => other !== id));
    // A newer patch of this field may have been made while it already held this one's value.
    for (const [request, patch] of this.#before) {
      if (patch.id === id && request > requestId) [patch.value, patch.row] = [first, row];
    }
    let seen = this.#seenNow();
    // While the edit was there its row had the number; now only this has it.
    if (value === first && typeof value === "number" && value !== 0 && callArguments(group).includes(id)) {
      seen = { ...seen, [id]: value };
    }
    const patched = withPatched(saved.patched, group, id, value, this.#ran);
    this.#storeSavedEdits(edits, seen, patched);
  }

  /** The robot's own change of a field, as the card shows it. */
  #robotRow(id: string): SavedEdit | undefined {
    return this.currentValues.find((row) => row.id === id && row.byRobot);
  }

  /** The robot says these fields have the values they have now. */
  #valuesMoved(before: ReadonlyMap<string, WireValue>, ids: readonly string[]): void {
    if (loadedAgain(this.groups, before, this.values)) {
      // The values are as uncertain as after a hello.
      this.#moved = new Set();
      this.#ran.clear();
      this.#prunePatched();
    } else {
      const ran = this.groups.filter((group) => {
        // Most messages are not about this, so look in the storage only for one that may be.
        if (this.#ran.has(group.id) || !setConstantsRan(group, before, this.values, [])) return false;
        const { edits, seen, patched } = this.#saved();
        return setConstantsRan(group, before, this.values, edits, seen, patched);
      });
      for (const { id } of ran) this.#ran.add(id);
      this.#mark([...ids.filter((id) => before.get(id) !== this.values.get(id)), ...ran.flatMap(callArguments)]);
      if (ran.length > 0) this.#startFromInit(new Set(ran.map(({ id }) => id)));
    }
    this.#robotValuesMoved();
  }

  /** Clear pre-Init patch records once the robot reset them to 0 or setConstants() ran. */
  #prunePatched(): void {
    const old = this.#saved();
    const patched = prunePatched(old.patched, this.groups, this.values, this.#ran);
    if (patched === old.patched) return;
    if (this.savedEditsStored) this.#storeSavedEdits(old.edits, old.seen, patched);
    else this.#patched = patched;
  }

  /** What these fields have now is meant, except a 0 in KodiConfig before setConstants() has run. */
  #mark(ids: readonly string[]): void {
    const open = this.groups.filter(({ id }) => isKodiConfig(id) && !this.#ran.has(id));
    const unset = new Set(open.flatMap((group) => group.fields.map(({ id }) => id)));
    const moved = new Set(this.#moved);
    for (const id of ids) {
      if (unset.has(id) && this.values.get(id) === 0) moved.delete(id);
      else moved.add(id);
    }
    this.#moved = moved;
  }

  /** setConstants() of these classes has just run: edits made before it now go back to what it set. */
  #startFromInit(ran: ReadonlySet<string>): void {
    const fields = this.groups.filter(({ id }) => ran.has(id)).flatMap((group) => group.fields);
    for (const { id } of fields) {
      const now = this.values.get(id);
      for (const patch of this.#before.values()) {
        // The new value may arrive before the robot's answer does.
        if (patch.id === id && patch.value === 0 && now !== patch.sent) {
          [patch.value, patch.row] = [now, this.#robotRow(id)];
        }
      }
    }
    const sent = new Set([...this.#before.values()].filter((p) => this.values.get(p.id) === p.sent).map((p) => p.id));
    this.#robotValuesMoved();
    this.#saveRobotValues((edit) =>
      ran.has(edit.groupId) ? startAfterInit(edit, sent.has(edit.id) ? undefined : this.values.get(edit.id)) : edit,
    );
  }

  /** Show what follows from the values at once, and store it a little later. */
  #robotValuesMoved(): void {
    this.#seen = withSeen(this.#seen, this.groups, this.values, this.#ran);
    this.#robotValuesTimer ??= setTimeout(() => this.#saveRobotValues(), ROBOT_VALUES_MS);
  }

  /** Store what the robot changed itself since the last time, and the numbers seen, if there is anything new. */
  #saveRobotValues(change = (edit: SavedEdit): SavedEdit => edit): void {
    if (this.#robotValuesTimer === null) return;
    clearTimeout(this.#robotValuesTimer);
    this.#robotValuesTimer = null;
    const old = this.#saved();
    const edits = withRobotValues(
      old.edits.map(change), this.groups, this.initial, this.values, Date.now(), this.#moved,
    );
    const seen = withSeen(old.seen, this.groups, this.values, this.#ran);
    const patched = prunePatched(old.patched, this.groups, this.values, this.#ran);
    this.#moveInitial(old.edits, edits);
    // Once storage failed, this page may not know the edits in it, so only a user edit tries again.
    const same = edits.length === old.edits.length && edits.every((edit) => old.edits.includes(edit));
    if (this.savedEditsStored && (!same || seen !== old.seen || patched !== old.patched)) {
      this.#storeSavedEdits(edits, seen, patched);
    } else {
      [this.savedEdits, this.#seen, this.#patched] = [edits, seen, patched];
    }
  }

  /** Count changes from where the rows did: those that got another start, and those that are gone. */
  #moveInitial(before: readonly SavedEdit[], after: readonly SavedEdit[]): void {
    const now = new Map(after.map((edit) => [edit.id, edit]));
    const firsts = before
      .map((edit): [string, WireValue] => [edit.id, (now.get(edit.id) ?? edit).first])
      .filter(([id, first]) => this.initial.has(id) && this.initial.get(id) !== first);
    if (firsts.length > 0) this.initial = new Map([...this.initial, ...firsts]);
  }

  #storeSavedEdits(edits: SavedEdit[], seen = this.#seenNow(), patched = this.#patchedNow()): void {
    this.savedEdits = edits;
    this.#seen = seen;
    this.#patched = patched;
    this.savedEditsStored = storeSavedEdits(this.#savedUrl, edits, seen, patched);
  }

  /** Offline the values are old, and another tab may have stored newer numbers. */
  #seenNow(): Seen {
    const { seen } = this.#saved();
    return this.state === "live" ? withSeen(seen, this.groups, this.values, this.#ran) : seen;
  }

  /** Same for pre-Init browser patches, pruned against live values and ran classes. */
  #patchedNow(): Patched {
    const { patched } = this.#saved();
    return this.state === "live" ? prunePatched(patched, this.groups, this.values, this.#ran) : patched;
  }

  #stopWaitingForOpModes(): void {
    if (this.#opModesTimer) clearTimeout(this.#opModesTimer);
    this.#opModesTimer = null;
    this.opModesLate = false;
  }

  #setStatus(id: string, status: FieldStatus): void {
    this.statuses = new Map(this.statuses).set(id, status);
  }

  #dropPending(): void {
    this.#forgetCommand();
    this.statuses = new Map(
      [...this.statuses].map(([id, status]): [string, FieldStatus] => [
        id,
        status.kind === "pending"
          ? { kind: "error", message: "Not confirmed: the connection was lost." }
          : status,
      ]),
    );
  }

  #forgetCommand(): void {
    if (this.#opModeRequest) this.#opModeDone(this.#opModeRequest.id);
    this.#stopAsked = null;
    this.opModeStoppedItself = false;
  }

  /** A new robot, or the same one restarted: nothing old still holds (except initial baseline across brief drops). */
  #forgetRobot(preserveInitial = false): void {
    this.revision = 0;
    this.groups = [];
    this.values = new Map();
    this.#moved = new Set();
    this.#ran.clear();
    this.statuses = new Map();
    if (!preserveInitial) this.initial = new Map();
    this.hasOpModes = false;
    this.opModes = [];
    this.opMode = { name: null, status: "STOPPED" };
    this.opModeProblem = null;
    this.#forgetCommand();
    this.#unreadable.clear();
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
    this.#before.clear();
    if (!socket) return;
    socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
    socket.close();
  }

  #clearTimers(): void {
    // What waits for this timer would be lost with it, so store it now.
    this.#saveRobotValues();
    if (this.#retry) clearTimeout(this.#retry);
    if (this.#pinger) clearInterval(this.#pinger);
    for (const timer of this.#patchTimers.values()) clearTimeout(timer);
    this.#patchTimers.clear();
    this.#stopWaitingForOpModes();
    this.#cancelFrame();
    this.#pendingTelemetry = null;
    this.#retry = this.#pinger = null;
  }
}
