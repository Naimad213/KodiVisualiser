import { getContext, setContext } from "svelte";
import type { Settings } from "../types";
import { robotPoseAt, type RobotPose } from "../sim/pose";
import { createAnimationController } from "../utils/animation";
import { calculateVisualizationPathTime } from "../utils/timeCalculator";
import type { ProjectStore } from "./project.svelte";

/** The playback clock, and where the planned robot is on it. */
export class Playback {
  percent = $state(0);
  playing = $state(false);
  loop = $state(true);

  #project: ProjectStore;
  #getSettings: () => Settings;
  #controller: ReturnType<typeof createAnimationController>;

  prediction = $derived.by(() =>
    calculateVisualizationPathTime(
      this.#project.doc.startPoint,
      this.#project.doc.lines,
      this.#getSettings(),
      this.#project.doc.sequence,
    ),
  );
  /** Seconds the clock runs for. */
  duration = $derived.by(() => this.prediction.totalTime);
  seconds = $derived((this.percent / 100) * this.duration);

  robotPose: RobotPose = $derived.by(() =>
    robotPoseAt(
      this.seconds,
      this.prediction.timeline,
      this.#project.doc.startPoint,
      this.#project.doc.lines,
      this.#getSettings(),
    ),
  );

  constructor(project: ProjectStore, getSettings: () => Settings) {
    this.#project = project;
    this.#getSettings = getSettings;
    this.#controller = createAnimationController(
      this.duration,
      (percent) => (this.percent = percent),
      () => (this.playing = false),
    );
    $effect(() => this.#controller.setDuration(this.duration));
    $effect(() => this.#controller.setLoop(this.loop));
    $effect(() => () => this.#controller.pause());
  }

  play() {
    this.#controller.play();
    this.playing = true;
  }

  pause() {
    this.#controller.pause();
    this.playing = false;
  }

  toggle() {
    if (this.playing) this.pause();
    else this.play();
  }

  seek(percent: number) {
    this.#controller.seekToPercent(percent);
  }

  reset() {
    this.#controller.reset();
    this.playing = false;
  }
}

const CONTEXT_KEY = Symbol("playback");

export function providePlayback(playback: Playback) {
  setContext(CONTEXT_KEY, playback);
}

export function usePlayback(): Playback {
  return getContext<Playback>(CONTEXT_KEY);
}
