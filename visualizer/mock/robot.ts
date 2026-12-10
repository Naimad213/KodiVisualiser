/**
 * A pretend robot on the BIOBUZZ field, driven by the ported KodiPursuit
 * follower. Editing the KodiConfig or Drive values changes how it moves, so the
 * app can be tried without a Control Hub. A second class of values covers the
 * other wire types.
 */
import { fromField, toField, toPoints, type StartPose } from "../src/planner/model";
import { DEFAULT_DRIVE, TUNED, missing, type PursuitParams } from "../src/pursuit/params";
import { STEP_SECONDS, Simulation, type Sample } from "../src/pursuit/sim";
import type {
  ConfigField,
  ConfigGroup,
  FieldType,
  RobotPath,
  ServerMessage,
  WireValue,
} from "../src/protocol/messages";
import { coerceValue } from "../src/protocol/values";

const DRIVE = "org.firstinspires.ftc.teamcode.Drive";
const TUNING = "org.firstinspires.ftc.teamcode.util.KodiConfig";
const ARM = "org.firstinspires.ftc.teamcode.ArmConstants";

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

type PatchResult = Extract<ServerMessage, { type: "patchResult" }>;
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

  constructor() {
    const positions = [0, 450, 900];
    for (const definition of [
      field(DRIVE, "running", "boolean", true),
      field(DRIVE, "route", "enum", "LOOP", { options: Object.keys(ROUTES) }),
      field(DRIVE, "speed", "double", DEFAULT_DRIVE.speed),
      field(DRIVE, "turnSpeed", "double", DEFAULT_DRIVE.turnSpeed),
      field(DRIVE, "kStatic", "float", 0.08),
      field(DRIVE, "lapCount", "int", 0),
      ...Object.entries(TUNED).map(([name, value]) => field(TUNING, name, "double", value)),
      field(ARM, "stages", "int", 3, { min: 1, max: 6 }),
      ...positions.map((ticks, index) =>
        field(ARM, `positions.${index}`, "int", ticks),
      ),
      field(ARM, "servoDirection", "int", 1, { min: -128, max: 127 }),
      field(ARM, "encoderOffset", "long", "9007199254740993"),
      field(ARM, "softLimit", "double", "Infinity"),
      field(ARM, "label", "string", "intake arm"),
      field(ARM, "note", "string", null),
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

  /** Advance the simulation, in the follower's own 10 ms steps. */
  step(milliseconds: number): void {
    this.#uptime += milliseconds;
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
    const three = (a: number, b: number, c: number, digits: number) =>
      [a, b, c].map((v) => v.toFixed(digits)).join(" / ");
    return {
      type: "telemetry",
      seq: ++this.#seq,
      timeMs: Math.round(this.#uptime),
      pose: { x: at.x, y: at.y, heading: ((START.heading + sim.heading) * Math.PI) / 180 },
      entries: [
        { key: "Pathing", value: status },
        { key: "Waypoint", value: String(sample?.index ?? 0) },
        { key: "Dist to Target", value: `${(sample?.dist ?? 0).toFixed(1)} mm` },
        { key: "Error X/Y/T", value: three(sample?.errX ?? 0, sample?.errY ?? 0, sample?.errTheta ?? 0, 1) },
        { key: "Power X/Y/R", value: three(sample?.powerX ?? 0, sample?.powerY ?? 0, sample?.powerR ?? 0, 2) },
        { key: "route", value: String(this.#value(DRIVE, "route")) },
        { key: "lap", value: String(this.#laps) },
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
    } else if (id === `${ARM}/stages`) {
      this.#resize(this.#fields.get(id)!.value as number);
    }
  }

  /** Like robot code replacing an array: the field list changes, so does the revision. */
  #resize(stages: number): void {
    const entries = [...this.#fields];
    const kept = entries.filter(([, f]) => f.path[0] !== "positions");
    const old = entries.filter(([, f]) => f.path[0] === "positions");
    if (old.length === stages) return;
    const resized = Array.from({ length: stages }, (_, index) =>
      old[index]?.[1] ?? field(ARM, `positions.${index}`, "int", index * 450),
    );
    const at = kept.findIndex(([id]) => id === `${ARM}/stages`) + 1;
    kept.splice(at, 0, ...resized.map((f): [string, Definition] => [idOf(f), f]));
    this.#fields = new Map(kept);
    this.revision++;
  }
}

function idOf(definition: Definition): string {
  return `${definition.group}/${definition.path.join("/")}`;
}
