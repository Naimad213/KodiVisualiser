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
  run = emptyRun();

  constructor(link: RobotConnection) {
    $effect(() => {
      const seq = link.seq;
      untrack(() => {
        if (!this.recording || seq === 0 || !link.pose) return;
        if (!addSample(this.run, link.timeMs, link.pose, link.entries)) {
          this.full = true;
          this.recording = false;
        }
        this.version++;
      });
    });
  }

  get count(): number {
    void this.version;
    return this.run.t.length;
  }

  get limit(): number {
    return RECORD_LIMIT;
  }

  start(): void {
    this.run = emptyRun();
    this.full = false;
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
    this.version++;
  }

  /** The run, once it has enough samples to judge. */
  get usable(): Run | null {
    void this.version;
    return this.run.t.length >= 3 ? this.run : null;
  }
}
