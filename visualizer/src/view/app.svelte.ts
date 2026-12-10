/** What the whole interface shares: the path, its simulated run and the robot. */
import { getContext, setContext } from "svelte";
import { FIELD_SIZE } from "../core/config/defaults";
import { ProjectStore } from "../core/state/project.svelte";
import type { BasePoint } from "../core/types";
import { clampFieldCoordinate } from "../core/utils/math";
import { defaultAddress, socketUrl } from "../live/address";
import { RobotConnection } from "../live/connection.svelte";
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
import type { DriveModel, PursuitParams } from "../pursuit/params";
import { STEP_SECONDS, simulate, type Run } from "../pursuit/sim";
import { Playback } from "./playback.svelte";

const ADDRESS_KEY = "kodi_address";
/** Millimeters from the last point to a new one added without a click. */
const NEW_LEG = 600;

export class AppState {
  project = new ProjectStore<PathDoc>(createDefaultPath());
  link = new RobotConnection();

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

  start(): void {
    this.address =
      localStorage.getItem(ADDRESS_KEY) ?? defaultAddress(window.location);
    this.connect();
  }

  connect(): void {
    const url = socketUrl(this.address);
    if (!url) {
      this.link.disconnect();
      this.link.problem = "Type the robot's address, such as 192.168.43.1.";
      return;
    }
    if (this.address === defaultAddress(window.location)) {
      localStorage.removeItem(ADDRESS_KEY);
    } else {
      localStorage.setItem(ADDRESS_KEY, this.address);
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
