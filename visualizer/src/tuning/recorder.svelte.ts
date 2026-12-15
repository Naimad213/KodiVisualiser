/** Records the robot's poses and speeds while the user is testing, to judge them like a simulated run. */
import { untrack } from "svelte";
import type { RobotConnection } from "../live/connection.svelte";
import { RECORD_LIMIT, addSample, emptyRun, type Run } from "./recording";

export class Recorder {
  recording = $state(false);
  /** Changes whenever the run gains a sample. */
  version = $state(0);
  /** True when the last recording ended because it was full. */
  full = $state(false);
  /** Why the last recording ended by itself, or null. */
  ended = $state<string | null>(null);
  run = emptyRun();
  #lastTime = -Infinity;

  #link: RobotConnection;

  constructor(link: RobotConnection) {
    this.#link = link;
    $effect(() => {
      const live = link.state === "live";
      untrack(() => this.connectionChanged(live));
    });
    $effect(() => {
      const seq = link.seq;
      untrack(() => this.telemetryArrived(seq));
    });
  }

  /** A lost connection ends the recording: two sessions are never one run. */
  connectionChanged(live: boolean): void {
    if (!live && this.recording) this.#end("The connection was lost, so the recording stopped.");
  }

  /** Take the latest telemetry frame, `seq` being its number. */
  telemetryArrived(seq: number): void {
    const link = this.#link;
    if (!this.recording || seq === 0) return;
    if (link.timeMs < this.#lastTime) {
      this.#end("The robot's clock restarted, so the recording stopped.");
      return;
    }
    this.#lastTime = link.timeMs;
    // A frame without a pose would repeat the last position.
    if (!link.pose || link.poseSeq !== seq) return;
    if (!addSample(this.run, link.timeMs, link.pose, link.entries)) {
      this.full = true;
      this.recording = false;
    }
    this.version++;
  }

  get count(): number {
    void this.version;
    return this.run.t.length;
  }

  get limit(): number {
    return RECORD_LIMIT;
  }

  #end(reason: string): void {
    this.recording = false;
    this.ended = reason;
  }

  start(): void {
    this.run = emptyRun();
    this.full = false;
    this.ended = null;
    this.#lastTime = -Infinity;
    this.version++;
    this.recording = true;
  }

  stop(): void {
    this.recording = false;
  }

  clear(): void {
    this.recording = false;
    this.run = emptyRun();
    this.full = false;
    this.ended = null;
    this.version++;
  }

  /** The run, once it has enough samples to judge. */
  get usable(): Run | null {
    void this.version;
    return this.run.t.length >= 3 ? this.run : null;
  }
}
