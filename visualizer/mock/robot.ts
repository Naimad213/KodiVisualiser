/**
 * A pretend robot on the BIOBUZZ field, driven by the ported KodiPursuit
 * follower. Editing the KodiConfig or Drive values changes how it moves, so the
 * app can be tried without a Control Hub. As on the robot, KodiConfig is 0 until
 * an OpMode is initialised, which runs the team's setConstants().
 */
import { fromField, toField, toPoints, type StartPose } from "../src/planner/model";
import { DEFAULT_DRIVE, TUNED, missing, type PursuitParams } from "../src/pursuit/params";
import { KF } from "../src/pursuit/kalman";
import { normalizeDeg360, robotToField } from "../src/pursuit/math";
import { STEP_SECONDS, Simulation, type Sample } from "../src/pursuit/sim";
import { seeded } from "../src/tuning/series";
import {
  GAMEPAD_BUTTONS,
  type ActiveOpMode,
  type ClientMessage,
  type ConfigField,
  type ConfigGroup,
  type FieldType,
  type GamepadId,
  type GamepadValues,
  type OpModeEntry,
  type RobotPath,
  type ServerMessage,
  type WireValue,
} from "../src/protocol/messages";
import { coerceValue } from "../src/protocol/values";

const DRIVE = "org.firstinspires.ftc.teamcode.Drive";
const TUNING = "org.firstinspires.ftc.teamcode.kodi.utils.KodiConfig";

const START: StartPose = { x: 900, y: 600, heading: 90 };

/** Waypoints as field points, with an end heading in the start frame or none. */
const ROUTES = {
  LOOP: [
    [2700, 600],
    [3050, 1780],
    [2700, 3000],
    [900, 3000],
    [560, 1780],
    [900, 600, 0],
  ],
  SHUTTLE: [
    [600, 2550, 0],
    [900, 600, 0],
  ],
  CORNERS: [
    [3000, 600, -90],
    [3000, 3000, -180],
    [600, 3000, 90],
    [900, 600, 0],
  ],
} satisfies Record<string, number[][]>;
type Route = keyof typeof ROUTES;

interface Definition {
  group: string;
  path: string[];
  type: FieldType;
  value: WireValue;
  options?: string[];
  min?: number;
  max?: number;
}

/**
 * The OpModes the pretend robot offers. The autonomous one drives its route, Drive follows gamepad 1,
 * and the last one is the SDK's own, which runs nothing of the team's code.
 */
const OPMODES: OpModeEntry[] = [
  { name: "Auto Pursuit", group: "Kodi", flavor: "AUTONOMOUS" },
  { name: "Drive", group: "Kodi", flavor: "TELEOP" },
  { name: "Pursuit Tuner", group: "Kodi", flavor: "TELEOP" },
  { name: "Test Gamepad", group: "$$$$$$$", flavor: "UTILITY" },
];
const AUTO = "Auto Pursuit";
const TELEOP = "Drive";

const AT_REST: Readonly<GamepadValues> = { lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0, buttons: 0 };

type PatchResult = Extract<ServerMessage, { type: "patchResult" }>;
type OpModeResult = Extract<ServerMessage, { type: "opModeResult" }>;
type Telemetry = Extract<ServerMessage, { type: "telemetry" }>;

const field = (
  group: string,
  path: string,
  type: FieldType,
  value: WireValue,
  extra: Partial<Definition> = {},
): Definition => ({ group, path: path.split("."), type, value, ...extra });

export class MockRobot {
  revision = 1;
  #fields = new Map<string, Definition>();
  #uptime = 0;
  #owed = 0;
  #seq = 0;
  #laps = 0;
  #sim!: Simulation;
  #last: Sample | null = null;
  #pathsDirty = true;
  #active: ActiveOpMode = { name: null, status: "STOPPED" };
  #opModesChanged = false;
  #gamepads: Record<GamepadId, GamepadValues> = { 1: AT_REST, 2: AT_REST };
  /** A noisy speed sensor and the robot's filter over it, for the tuning charts. */
  #noise = seeded(11);
  #speedFilter = new KF(0, 0, 0);

  constructor() {
    for (const definition of [
      field(DRIVE, "running", "boolean", true),
      field(DRIVE, "route", "enum", "LOOP", { options: Object.keys(ROUTES) }),
      field(DRIVE, "speed", "double", DEFAULT_DRIVE.speed),
      field(DRIVE, "turnSpeed", "double", DEFAULT_DRIVE.turnSpeed),
      field(DRIVE, "kStatic", "float", 0.08),
      field(DRIVE, "lapCount", "int", 0, { min: 0, max: 1000000 }),
      ...Object.keys(TUNED).map((name) => field(TUNING, name, "double", 0)),
    ]) {
      this.#fields.set(idOf(definition), definition);
    }
    this.#restart();
  }

  schema(): ConfigGroup[] {
    const groups = new Map<string, ConfigGroup>();
    for (const [id, definition] of this.#fields) {
      let group = groups.get(definition.group);
      if (!group) {
        const name = definition.group.slice(definition.group.lastIndexOf(".") + 1);
        group = { id: definition.group, name, fields: [] };
        groups.set(definition.group, group);
      }
      const entry: ConfigField = {
        id,
        path: definition.path,
        type: definition.type,
        value: definition.value,
      };
      if (definition.options) entry.options = definition.options;
      if (definition.min !== undefined) entry.min = definition.min;
      if (definition.max !== undefined) entry.max = definition.max;
      group.fields.push(entry);
    }
    return [...groups.values()];
  }

  values(): Map<string, WireValue> {
    return new Map([...this.#fields].map(([id, f]) => [id, f.value]));
  }

  patch(request: {
    requestId: number;
    revision: number;
    id: string;
    value: unknown;
  }): PatchResult {
    const head = {
      type: "patchResult" as const,
      requestId: request.requestId,
      id: request.id,
    };
    if (request.revision !== this.revision) {
      return {
        ...head,
        ok: false,
        error: { code: "stale_schema", message: "The config list changed. Try again." },
      };
    }
    const target = this.#fields.get(request.id);
    if (!target) {
      return {
        ...head,
        ok: false,
        error: { code: "unknown_field", message: "No such field." },
      };
    }
    const coerced = coerceValue(target, request.value);
    if (!coerced.ok) {
      return {
        ...head,
        ok: false,
        error: { code: coerced.code, message: coerced.message },
      };
    }
    target.value = coerced.value;
    this.#applied(request.id);
    return { ...head, ok: true, value: target.value };
  }

  opModes(): OpModeEntry[] {
    return OPMODES;
  }

  active(): ActiveOpMode {
    return this.#active;
  }

  /** True once after the active OpMode changed. */
  takeOpModesChanged(): boolean {
    const changed = this.#opModesChanged;
    this.#opModesChanged = false;
    return changed;
  }

  /** The same rules the Java hub applies. */
  command(message: Extract<ClientMessage, { type: "opMode" }>): OpModeResult {
    const head = { type: "opModeResult" as const, requestId: message.requestId };
    const refuse = (code: "unknown_opmode" | "bad_state", text: string): OpModeResult => ({
      ...head,
      ok: false,
      error: { code, message: text },
    });
    const { status } = this.#active;
    if (message.action === "init") {
      const entry = OPMODES.find((o) => o.name === message.name);
      if (!entry) return refuse("unknown_opmode", "No OpMode has that name.");
      if (status !== "STOPPED") return refuse("bad_state", "Stop the running OpMode first.");
      this.#active = { name: message.name, status: "INIT" };
      if (entry.flavor !== "UTILITY") this.#setConstants();
      if (message.name === AUTO) this.#restart();
    } else if (message.action === "start") {
      if (status !== "INIT") return refuse("bad_state", "Initialize an OpMode first.");
      this.#active = { ...this.#active, status: "RUNNING" };
    } else {
      this.#active = { name: null, status: "STOPPED" };
    }
    // No OpMode or part of one sees the values from before it.
    this.#gamepads = { 1: AT_REST, 2: AT_REST };
    this.#opModesChanged = true;
    return { ...head, ok: true };
  }

  /** What the team typed in its code. Like there, it replaces what was edited live. */
  #setConstants(): void {
    for (const [name, value] of Object.entries(TUNED)) this.#fields.get(`${TUNING}/${name}`)!.value = value;
  }

  /** Give the OpMode these values. False if there is none to receive them. */
  applyGamepad(id: GamepadId, values: GamepadValues): boolean {
    if (this.#active.status === "STOPPED") return false;
    this.#gamepads[id] = values;
    return true;
  }

  resetGamepad(id: GamepadId): void {
    this.#gamepads[id] = AT_REST;
  }

  /** The Drive TeleOp: the left stick moves the robot in its own frame, the right one turns it. */
  #driveByGamepad(seconds: number): void {
    const { lx, ly, rx } = this.#gamepads[1];
    const sim = this.#sim;
    const speed = this.#number(DRIVE, "speed");
    // Up on a stick is negative, and turning right is clockwise.
    const [vx, vy] = robotToField(lx * speed, -ly * speed, sim.heading);
    sim.x += vx * seconds;
    sim.y += vy * seconds;
    sim.heading = normalizeDeg360(sim.heading - rx * this.#number(DRIVE, "turnSpeed") * seconds);
  }

  /** Advance the simulation, in the follower's own 10 ms steps. */
  step(milliseconds: number): void {
    this.#uptime += milliseconds;
    if (this.#active.status === "RUNNING" && this.#active.name === TELEOP) {
      this.#driveByGamepad(Math.min(milliseconds / 1000, 0.5));
      return;
    }
    if (this.#active.status !== "RUNNING" || this.#active.name !== AUTO) return;
    if (!this.#value(DRIVE, "running")) return;
    // A stalled computer should not turn into a burst of catching up.
    this.#owed = Math.min(this.#owed + milliseconds / 1000, 0.5);
    const params = this.#params();
    const drive = {
      ...DEFAULT_DRIVE,
      speed: this.#number(DRIVE, "speed"),
      turnSpeed: this.#number(DRIVE, "turnSpeed"),
    };
    while (this.#owed >= STEP_SECONDS) {
      this.#owed -= STEP_SECONDS;
      if (!this.#sim.controller.running) {
        if (this.#sim.status !== "FINISHED") return;
        this.#laps++;
        this.#fields.get(`${DRIVE}/lapCount`)!.value = this.#laps;
        this.#sim.start(this.#waypoints(), params);
      }
      this.#last = this.#sim.step(params, drive);
    }
  }

  telemetry(): Telemetry {
    const sim = this.#sim;
    const at = toField(START, sim.x, sim.y);
    const sample = this.#last;
    const running = Boolean(this.#value(DRIVE, "running"));
    const status =
      sim.status === "NOT_TUNED"
        ? `NOT_TUNED: set ${missing(this.#params())}`
        : running
          ? sim.status
          : "stopped";
    const params = this.#params();
    const real = Math.hypot(sample?.vx ?? 0, sample?.vy ?? 0);
    const raw = Math.max(0, real + (this.#noise() - 0.5) * 120);
    this.#speedFilter.setNoise(params.kalmanQ, params.kalmanR);
    const filtered =
      params.kalmanQ > 0 && params.kalmanR > 0 ? this.#speedFilter.update(raw) : raw;
    if (!(params.kalmanQ > 0 && params.kalmanR > 0)) this.#speedFilter.reset(raw);
    const three = (a: number, b: number, c: number, digits: number) =>
      [a, b, c].map((v) => v.toFixed(digits)).join(" / ");
    return {
      type: "telemetry",
      seq: ++this.#seq,
      timeMs: Math.round(this.#uptime),
      pose: { x: at.x, y: at.y, heading: ((START.heading + sim.heading) * Math.PI) / 180 },
      entries: [
        { key: "OpMode", value: `${this.#active.name ?? "none"} ${this.#active.status.toLowerCase()}` },
        { key: "Pathing", value: status },
        { key: "Waypoint", value: String(sample?.index ?? 0) },
        { key: "Dist to Target", value: `${(sample?.dist ?? 0).toFixed(1)} mm` },
        { key: "Error X/Y/T", value: three(sample?.errX ?? 0, sample?.errY ?? 0, sample?.errTheta ?? 0, 1) },
        { key: "Power X/Y/R", value: three(sample?.powerX ?? 0, sample?.powerY ?? 0, sample?.powerR ?? 0, 2) },
        { key: "rawSpeed", value: raw.toFixed(0) },
        { key: "filteredSpeed", value: filtered.toFixed(0) },
        { key: "route", value: String(this.#value(DRIVE, "route")) },
        { key: "lap", value: String(this.#laps) },
        { key: "gamepad1", value: describe(this.#gamepads[1]) },
        { key: "gamepad2", value: describe(this.#gamepads[2]) },
      ],
    };
  }

  /** The legs the follower is chasing, from the start through each waypoint. */
  paths(): RobotPath[] {
    const stops = ROUTES[this.#value(DRIVE, "route") as Route];
    const points: [number, number][] = [
      [START.x, START.y],
      ...stops.map(([x, y]): [number, number] => [x, y]),
    ];
    return [{ id: "route", points }];
  }

  /** True once after the route changed. */
  takePathsChanged(): boolean {
    const dirty = this.#pathsDirty;
    this.#pathsDirty = false;
    return dirty;
  }

  #value(group: string, name: string): WireValue {
    return this.#fields.get(`${group}/${name}`)!.value;
  }

  /** A tuning figure; the strings for infinities count as 0, as unset. */
  #number(group: string, name: string): number {
    const value = this.#value(group, name);
    return typeof value === "number" ? value : 0;
  }

  /** Read afresh each time, as the robot reads KodiConfig every loop. */
  #params(): PursuitParams {
    return Object.fromEntries(
      Object.keys(TUNED).map((name) => [name, this.#number(TUNING, name)]),
    ) as unknown as PursuitParams;
  }

  #waypoints() {
    const stops: number[][] = ROUTES[this.#value(DRIVE, "route") as Route];
    return toPoints(
      stops.map(([x, y, heading]) => ({
        ...fromField(START, { x, y }),
        heading: heading ?? null,
      })),
    );
  }

  /** Put the robot back on its start and run the route from there. */
  #restart(): void {
    this.#sim = new Simulation();
    this.#last = null;
    this.#sim.start(this.#waypoints(), this.#params());
  }

  #applied(id: string): void {
    if (id === `${DRIVE}/route`) {
      this.#restart();
      this.#pathsDirty = true;
    } else if (id.startsWith(`${TUNING}/`)) {
      // A run that gave up starts again once a value is changed.
      if (!this.#sim.controller.running) this.#restart();
    }
  }
}

function describe({ lx, ly, rx, ry, lt, rt, buttons }: GamepadValues): string {
  const pair = (a: number, b: number) => `${a.toFixed(2)} ${b.toFixed(2)}`;
  const held = GAMEPAD_BUTTONS.filter((_, bit) => buttons & (1 << bit));
  return [`L ${pair(lx, ly)} R ${pair(rx, ry)} T ${pair(lt, rt)}`, ...held].join(" ");
}

function idOf(definition: Definition): string {
  return `${definition.group}/${definition.path.join("/")}`;
}
