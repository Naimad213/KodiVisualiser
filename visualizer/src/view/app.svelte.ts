/*
 * MOD LOG
 * - 2026-12-28 | 95848eb | pre-release | importPath, useRobotPath: replace path in one undo step from Java or robot points.
 * - 2026-12-28 | 2979949 | pre-release | gamepad, constructor: wire BrowserGamepad to connection and shut off on teardown.
 * - 2026-12-28 | 6caa45f | pre-release | RobotPathResult, useRobotPath: return startMoved and user-facing summary text.
 * - 2027-01-01 | pre-release | pre-release | start, connect, constructor: go on without the saved address when storage is blocked, and store what is waiting when the page is left.
 */
/** What the whole interface shares: the path, its simulated run and the robot. */
import { getContext, setContext } from "svelte";
import { FIELD_SIZE } from "../lib/config/defaults";
import { ProjectStore } from "../lib/state/project.svelte";
import type { BasePoint } from "../lib/types";
import { clampFieldCoordinate } from "../lib/utils/math";
import { connectsOnLoad, defaultAddress, socketUrl } from "../live/address";
import { RobotConnection } from "../live/connection.svelte";
import { BrowserGamepad } from "../live/gamepad.svelte";
import type { ImportedPath } from "../planner/importJava";
import { mirrorPath, type MirrorAxis } from "../planner/mirror";
import {
  createDefaultPath,
  fileName,
  fromField,
  parsePath,
  serializePath,
  toField,
  toPoints,
  type PathDoc,
  type StartPose,
  type Waypoint,
} from "../planner/model";
import { pathFromRobot } from "../planner/robotPath";
import type { RobotPath } from "../protocol/messages";
import { TUNED, type DriveModel, type PursuitParams } from "../pursuit/params";
import { STEP_SECONDS, simulate, type Run } from "../pursuit/sim";
import type { Kind } from "../tuning/advice";
import { judgeRecording, judgeSimulation } from "../tuning/judge";
import { Recorder } from "../tuning/recorder.svelte";
import { guessKind, type TestPath } from "../tuning/testpaths";
import { Playback } from "./playback.svelte";

export const TABS = ["Path", "Geometry", "Tune", "Config", "Telemetry"] as const;
export type Tab = (typeof TABS)[number];

const PURSUIT_NAMES = Object.keys(TUNED) as (keyof PursuitParams)[];

const ADDRESS_KEY = "kodi_address";
/** Millimeters from the last point to a new one added without a click. */
const NEW_LEG = 600;

export type RobotPathResult = { ok: true; startMoved: boolean; text: string } | { ok: false; text: string };

export class AppState {
  project = new ProjectStore<PathDoc>(createDefaultPath());
  link = new RobotConnection();
  /** Poses and speeds recorded from the robot while testing. */
  recorder = new Recorder(this.link);
  /** Drives the robot from a controller on this computer; off until the user turns it on. */
  gamepad = new BrowserGamepad(this.link);
  /** The side panel's open tab. */
  tab = $state<Tab>("Path");
  /** What the run is judged as; "AUTO" picks from the path. */
  kind = $state<Kind | "AUTO">("AUTO");

  /** The whole path as the follower would drive it, redone after each edit. */
  run: Run = $derived(
    simulate(
      toPoints(this.project.doc.waypoints),
      this.project.doc.pursuit,
      this.project.doc.drive,
    ),
  );
  // Reads `run` as it is built, so it has to come after it.
  playback = new Playback(() => this.run.samples.length * STEP_SECONDS);

  /** The simulated robot at the playback time, or null before it moves. */
  moment = $derived.by(() => {
    const index = Math.floor(this.playback.seconds / STEP_SECONDS) - 1;
    return index < 0 ? null : this.run.samples[Math.min(index, this.run.samples.length - 1)];
  });

  judgedAs: Kind = $derived(
    this.kind === "AUTO" ? guessKind(this.project.doc.waypoints) : this.kind,
  );
  /** How the simulated run measured up, or null with nothing to measure. */
  simJudged = $derived(judgeSimulation(this.run.samples, this.project.doc.waypoints));
  /** The same for the recorded robot run. */
  recJudged = $derived.by(() => {
    void this.recorder.version;
    return judgeRecording(this.recorder.run, this.project.doc.waypoints);
  });

  /** The robot's own pursuit values: where each lives and what it holds now. */
  robotPursuit = $derived.by(() => {
    const group = this.link.groups.find((g) =>
      g.fields.some((f) => f.path.length === 1 && f.path[0] === "targetR") &&
      g.fields.some((f) => f.path.length === 1 && f.path[0] === "hV"),
    );
    if (!group) return null;
    const found: Partial<Record<keyof PursuitParams, { id: string; value: number }>> = {};
    for (const name of PURSUIT_NAMES) {
      const field = group.fields.find((f) => f.path.length === 1 && f.path[0] === name);
      const value = field ? this.link.values.get(field.id) : undefined;
      if (field && typeof value === "number") found[name] = { id: field.id, value };
    }
    return found;
  });

  /** The pursuit values that differ between the plan and the robot. */
  differing = $derived.by(() => {
    const robot = this.robotPursuit;
    if (!robot) return [];
    const plan = this.project.doc.pursuit;
    return PURSUIT_NAMES.filter((n) => robot[n] !== undefined && robot[n]!.value !== plan[n]);
  });

  #selected = $state<number | null>(0);
  /** The selected waypoint, if it still exists. */
  selected = $derived(
    this.#selected !== null && this.#selected < this.project.doc.waypoints.length
      ? this.#selected
      : null,
  );

  fileName = $state("auto");
  address = $state("");
  snap = $state(false);
  /** A short message about the last file action. */
  notice = $state<string | null>(null);

  constructor() {
    $effect(() => () => this.gamepad.turnOff());
    $effect(() => {
      const left = () => this.link.saveNow();
      window.addEventListener("pagehide", left);
      return () => window.removeEventListener("pagehide", left);
    });
  }

  start(): void {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(ADDRESS_KEY);
    } catch {
      // Storage is blocked, so there is no saved address.
    }
    this.address = saved?.trim() ? saved : defaultAddress(window.location);
    if (connectsOnLoad(window.location, saved)) {
      this.connect();
    }
  }

  connect(): void {
    const url = socketUrl(this.address);
    if (!url) {
      this.link.disconnect();
      this.link.problem = "Type the robot's address, such as 192.168.43.1.";
      return;
    }
    try {
      if (this.address === defaultAddress(window.location)) localStorage.removeItem(ADDRESS_KEY);
      else localStorage.setItem(ADDRESS_KEY, this.address);
    } catch {
      // Private windows can refuse storage; the address then lasts until the page closes.
    }
    this.link.connect(url);
  }

  select(index: number | null): void {
    this.#selected = index;
  }

  /** Where a waypoint is on the field. */
  place(waypoint: Waypoint): BasePoint {
    return toField(this.project.doc.start, waypoint.x, waypoint.y);
  }

  /** The waypoint's figures for a field position, to the nearest millimeter. */
  local(point: BasePoint): { x: number; y: number } {
    const { x, y } = fromField(this.project.doc.start, point);
    // Adding 0 turns -0 into 0.
    return { x: Math.round(x) + 0, y: Math.round(y) + 0 };
  }

  /** Add a waypoint at a field position, or a short way toward the middle. */
  addWaypoint(at?: BasePoint): void {
    const { start, waypoints } = this.project.doc;
    let point = at;
    if (!point) {
      const last = waypoints.length ? this.place(waypoints[waypoints.length - 1]) : start;
      const dx = FIELD_SIZE / 2 - last.x;
      const dy = FIELD_SIZE / 2 - last.y;
      const away = Math.hypot(dx, dy) || 1;
      point = {
        x: clampFieldCoordinate(last.x + (dx / away) * NEW_LEG),
        y: clampFieldCoordinate(last.y + (dy / away) * NEW_LEG),
      };
    }
    const added: Waypoint = { ...this.local(point), heading: null };
    this.project.apply((doc) => ({ ...doc, waypoints: [...doc.waypoints, added] }));
    this.#selected = this.project.doc.waypoints.length - 1;
  }

  editWaypoint(index: number, patch: Partial<Waypoint>): (doc: PathDoc) => PathDoc {
    return (doc) => ({
      ...doc,
      waypoints: doc.waypoints.map((w, i) => (i === index ? { ...w, ...patch } : w)),
    });
  }

  removeWaypoint(index: number): void {
    this.project.apply((doc) => ({
      ...doc,
      waypoints: doc.waypoints.filter((_, i) => i !== index),
    }));
    const left = this.project.doc.waypoints.length;
    this.#selected = left ? Math.min(index, left - 1) : null;
  }

  /** Swap a waypoint with its neighbor. */
  reorder(index: number, by: -1 | 1): void {
    const other = index + by;
    this.project.apply((doc) => {
      if (other < 0 || other >= doc.waypoints.length) return doc;
      const waypoints = [...doc.waypoints];
      [waypoints[index], waypoints[other]] = [waypoints[other], waypoints[index]];
      return { ...doc, waypoints };
    });
    this.#selected = other;
  }

  setStart(patch: Partial<StartPose>): void {
    this.project.apply((doc) => ({ ...doc, start: { ...doc.start, ...patch } }));
  }

  setPursuit(name: keyof PursuitParams, value: number): void {
    this.project.apply((doc) => ({ ...doc, pursuit: { ...doc.pursuit, [name]: value } }));
  }

  setDrive(name: keyof DriveModel, value: number): void {
    this.project.apply((doc) => ({ ...doc, drive: { ...doc.drive, [name]: value } }));
  }

  /** Mirror the whole path across the field's middle. One undo step. */
  mirror(axis: MirrorAxis): void {
    if (this.project.doc.waypoints.length === 0) return;
    this.playback.reset();
    this.project.apply((doc) => mirrorPath(doc, axis));
  }

  /** Replace the waypoints with one of the on-robot tuner's test paths. Undo brings the old ones back. */
  loadTest(test: TestPath): void {
    this.playback.reset();
    this.project.apply((doc) => ({ ...doc, waypoints: test.waypoints.map((w) => ({ ...w })) }));
    this.#selected = 0;
    this.kind = "AUTO";
  }

  /** Replace the waypoints, and the start if the code has one, with imported ones. One undo step. */
  importPath({ start, waypoints }: Pick<ImportedPath, "start" | "waypoints">): void {
    this.playback.reset();
    this.project.apply((doc) => ({ ...doc, start: { ...doc.start, ...start }, waypoints }));
    this.#selected = 0;
  }

  /** Replace the plan's path with one the robot sent. Returns what happened, worded for the user. */
  useRobotPath(path: RobotPath): RobotPathResult {
    const result = pathFromRobot(path.points, this.project.doc.start);
    if ("error" in result) return { ok: false, text: result.error };
    this.importPath(result);
    const { start, startMoved, waypoints } = result;
    const count = waypoints.length;
    return {
      ok: true,
      startMoved,
      text: startMoved
        ? `The start moved to ${start.x}, ${start.y}. Its heading stays ${start.heading}°, because the robot does not send one: check it.`
        : `Took ${count} ${count === 1 ? "waypoint" : "waypoints"} from the robot. The start did not move.`,
    };
  }

  /** Take the robot's pursuit values into the plan. */
  pullFromRobot(): void {
    const robot = this.robotPursuit;
    if (!robot) return;
    this.project.apply((doc) => {
      const pursuit = { ...doc.pursuit };
      for (const name of PURSUIT_NAMES) {
        const held = robot[name];
        if (held) pursuit[name] = held.value;
      }
      return { ...doc, pursuit };
    });
  }

  /** Send the plan's pursuit values to the robot; returns how many were sent. */
  pushToRobot(): number {
    const robot = this.robotPursuit;
    if (!robot) return 0;
    let sent = 0;
    for (const name of this.differing) {
      if (this.link.patch(robot[name]!.id, this.project.doc.pursuit[name])) sent++;
    }
    return sent;
  }

  async open(file: File): Promise<void> {
    const result = parsePath(await file.text());
    if (!result.ok) {
      this.notice = `Could not open ${file.name}. ${result.error}`;
      return;
    }
    this.playback.reset();
    this.project.load(result.doc);
    this.#selected = 0;
    this.fileName = file.name.replace(/(\.kodi)?\.json$/i, "");
    this.notice = result.warning ?? `Opened ${file.name}.`;
  }

  save(): void {
    const name = fileName(this.fileName.trim() || "auto");
    download(name, serializePath(this.project.doc), "application/json");
    this.project.markSaved();
    this.notice = `Saved ${name} to your downloads.`;
  }
}

export function download(name: string, content: string, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const KEY = Symbol("app");

export function provideApp(app: AppState): void {
  setContext(KEY, app);
}

export function useApp(): AppState {
  return getContext<AppState>(KEY);
}
