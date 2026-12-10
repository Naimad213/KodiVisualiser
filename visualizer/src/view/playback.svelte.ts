/** The playback clock over a simulated run. */
import { createAnimationController } from "../core/utils/animation";

export class Playback {
  percent = $state(0);
  playing = $state(false);
  loop = $state(true);

  #length: () => number;
  #controller: ReturnType<typeof createAnimationController>;

  /** Seconds the run takes. */
  duration = $derived.by(() => this.#length());
  seconds = $derived((this.percent / 100) * this.duration);

  constructor(length: () => number) {
    this.#length = length;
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
