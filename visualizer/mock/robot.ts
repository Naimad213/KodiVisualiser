/**
 * A pretend robot: it drives a route with the planner's own motion math and
 * has config values that cover every wire type. Editing the "Drive" values
 * changes how it moves, so the app can be tried without a Control Hub.
 */
import { DEFAULT_SETTINGS } from "../src/core/config/defaults";
import { robotPoseAt } from "../src/core/sim/pose";
import type { AtomicPath, Path, Settings, StartPose } from "../src/core/types";
import { createSegment } from "../src/core/utils/normalize";
import { flattenToAtomicSegments } from "../src/core/utils/pathTraversal";
import { calculateVisualizationPathTime } from "../src/core/utils/timeCalculator";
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
const ARM = "org.firstinspires.ftc.teamcode.ArmConstants";

const ROUTES = ["LOOP", "FIGURE_EIGHT", "STRAIGHT"] as const;
type Route = (typeof ROUTES)[number];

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

const point = (x: number, y: number) => ({ x, y });

function curve(x: number, y: number, ...controls: [number, number][]): AtomicPath {
  const segment = createSegment(x, y);
  segment.controlPoints = controls.map(([cx, cy]) => point(cx, cy));
  return segment;
}

/** Each route ends where it starts (or comes back), so it can repeat forever. */
function routeLines(route: Route): { start: StartPose; lines: Path[] } {
  const start: StartPose = { x: 36, y: 36, headingDeg: 0 };
  switch (route) {
    case "LOOP":
      return {
        start,
        lines: [
          curve(106, 36, [71, 20]),
          curve(106, 106, [122, 71]),
          curve(36, 106, [71, 122]),
          curve(36, 36, [20, 71]),
        ],
      };
    case "FIGURE_EIGHT":
      return {
        start,
        lines: [
          curve(106, 106, [100, 30], [42, 112]),
          curve(106, 36, [135, 71]),
          curve(36, 106, [42, 30], [100, 112]),
          curve(36, 36, [7, 71]),
        ],
      };
    case "STRAIGHT":
      return {
        start,
        lines: [curve(106, 36), curve(36, 36)],
      };
  }
}

export class MockRobot {
  revision = 1;
  #fields = new Map<string, Definition>();
  #time = 0;
  #uptime = 0;
  #seq = 0;
  #laps = 0;
  #route!: ReturnType<typeof routeLines>;
  #timeline!: ReturnType<typeof calculateVisualizationPathTime>;
  #pathsDirty = true;

  constructor() {
    const positions = [0, 450, 900];
    for (const definition of [
      field(DRIVE, "running", "boolean", true),
      field(DRIVE, "route", "enum", "LOOP", { options: [...ROUTES] }),
      field(DRIVE, "maxVelocity", "double", 40),
      field(DRIVE, "maxAcceleration", "double", 35),
      field(DRIVE, "PID.kP", "double", 0.1),
      field(DRIVE, "PID.kI", "double", 0),
      field(DRIVE, "PID.kD", "double", 0.012),
      field(DRIVE, "kStatic", "float", 0.08),
      field(DRIVE, "lapCount", "int", 0),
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
    this.#plan();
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

  /** Advance the simulation. */
  step(milliseconds: number): void {
    this.#uptime += milliseconds;
    if (!this.#value("running")) return;
    this.#time += milliseconds / 1000;
    const total = this.#timeline.totalTime;
    if (total > 0 && this.#time >= total) {
      this.#laps += Math.floor(this.#time / total);
      this.#time %= total;
      this.#fields.get(`${DRIVE}/lapCount`)!.value = this.#laps;
    }
  }

  telemetry(): Telemetry {
    const pose = robotPoseAt(
      this.#time,
      this.#timeline.timeline,
      this.#route.start,
      this.#route.lines,
      this.#settings(),
    );
    const heading = (pose.heading * Math.PI) / 180;
    return {
      type: "telemetry",
      seq: ++this.#seq,
      timeMs: Math.round(this.#uptime),
      pose: { x: pose.x, y: pose.y, heading },
      entries: [
        { key: "status", value: this.#value("running") ? "driving" : "stopped" },
        { key: "x", value: pose.x.toFixed(1) },
        { key: "y", value: pose.y.toFixed(1) },
        { key: "heading (deg)", value: pose.heading.toFixed(0) },
        { key: "route", value: String(this.#value("route")) },
        { key: "lap", value: String(this.#laps) },
      ],
    };
  }

  paths(): RobotPath[] {
    return flattenToAtomicSegments(this.#route.start, this.#route.lines).map(
      ({ curve: shape }, index) => ({
        id: `segment-${index + 1}`,
        points: shape.sample(40).map(({ x, y }) => [round(x), round(y)]),
      }),
    );
  }

  /** True once after the route changed. */
  takePathsChanged(): boolean {
    const dirty = this.#pathsDirty;
    this.#pathsDirty = false;
    return dirty;
  }

  #value(name: string): WireValue {
    return this.#fields.get(`${DRIVE}/${name}`)!.value;
  }

  #number(name: string, fallback: number): number {
    const value = this.#value(name);
    return typeof value === "number" && value > 0 ? value : fallback;
  }

  #settings(): Settings {
    const velocity = this.#number("maxVelocity", 1);
    const acceleration = this.#number("maxAcceleration", 1);
    return {
      ...DEFAULT_SETTINGS,
      forwardVelocity: velocity,
      strafeVelocity: velocity,
      maxAcceleration: acceleration,
      maxDeceleration: acceleration,
    };
  }

  #plan(): void {
    this.#route = routeLines(this.#value("route") as Route);
    this.#timeline = calculateVisualizationPathTime(
      this.#route.start,
      this.#route.lines,
      this.#settings(),
    );
  }

  #applied(id: string): void {
    if (id === `${DRIVE}/route`) {
      this.#plan();
      this.#time = 0;
      this.#pathsDirty = true;
    } else if (
      id === `${DRIVE}/maxVelocity` ||
      id === `${DRIVE}/maxAcceleration`
    ) {
      // Keep the robot at the same fraction of the lap under the new speed.
      const before = this.#timeline.totalTime;
      this.#plan();
      if (before > 0) this.#time *= this.#timeline.totalTime / before;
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

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
