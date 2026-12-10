<script lang="ts">
  import { Pause, Play, Repeat, RotateCcw } from "@lucide/svelte";
  import { getAngularDifference } from "../core/utils/math";
  import { flattenToAtomicSegments } from "../core/utils/pathTraversal";
  import { useApp } from "./app.svelte";

  const app = useApp();
  const { playback, project, editor } = app;

  const segments = $derived(flattenToAtomicSegments(project.doc.startPoint, project.doc.lines));
  /** One block per path and wait, as wide as the time it takes. */
  const blocks = $derived(
    playback.prediction.timeline.map((event, index) => {
      const path = segments.findIndex((s) => s.line.id === event.lineId);
      return {
        key: `${index}-${event.lineId ?? "wait"}`,
        wait: event.type === "wait",
        lineId: event.lineId,
        // A "wait" that changes heading is the robot turning on the spot.
        label:
          event.type !== "wait"
            ? String(path + 1)
            : Math.abs(getAngularDifference(event.startHeading ?? 0, event.targetHeading ?? 0)) > 0.5
              ? "Turn"
              : "Wait",
        seconds: event.duration,
      };
    }),
  );

  function clock(seconds: number): string {
    const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
    const tenths = Math.round(safe * 10);
    const minutes = Math.floor(tenths / 600);
    const rest = ((tenths % 600) / 10).toFixed(1).padStart(4, "0");
    return `${minutes}:${rest}`;
  }
</script>

<div class="bar on-bar">
  <button class="btn primary play" onclick={() => playback.toggle()} aria-label={playback.playing ? "Pause" : "Play"} title="Space">
    {#if playback.playing}
      <Pause size={18} aria-hidden="true" />
    {:else}
      <Play size={18} aria-hidden="true" />
    {/if}
  </button>
  <button class="btn icon" onclick={() => playback.reset()} aria-label="Back to start">
    <RotateCcw size={16} aria-hidden="true" />
  </button>
  <button class="btn icon" aria-pressed={playback.loop} onclick={() => (playback.loop = !playback.loop)} aria-label="Repeat">
    <Repeat size={16} aria-hidden="true" />
  </button>

  <p class="clock">
    <span>{clock(playback.seconds)}</span>
    <small>of {clock(playback.duration)}</small>
  </p>

  <div class="track">
    <div class="blocks" aria-hidden="true">
      {#each blocks as block (block.key)}
        <div
          class="block"
          class:wait={block.wait}
          class:selected={!block.wait && block.lineId !== undefined && editor.selectedPathIds.includes(block.lineId)}
          style:flex-grow={block.seconds}
        >
          <span>{block.label}</span>
        </div>
      {/each}
    </div>
    <div class="head" style:left="{playback.percent}%" aria-hidden="true"></div>
    <input
      type="range"
      min="0"
      max="100"
      step="0.1"
      value={playback.percent}
      oninput={(e) => {
        playback.pause();
        playback.seek(Number(e.currentTarget.value));
      }}
      aria-label="Playback position"
      aria-valuetext="{clock(playback.seconds)} of {clock(playback.duration)}"
    />
  </div>
</div>

<style>
  .bar {
    grid-area: play;
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.55rem 0.75rem;
    background: var(--bar);
    color: var(--on-bar);
  }

  .play {
    width: 3.2rem;
    min-height: 2.6rem;
  }

  .bar :global(.btn[aria-pressed="true"]) {
    background: var(--on-bar);
    color: var(--bar);
  }

  .clock {
    display: flex;
    flex-direction: column;
    min-width: 5.6rem;
    margin-left: 0.4rem;
    font-variant-numeric: tabular-nums;
    line-height: 1;
  }

  .clock span {
    font-size: 1.85rem;
    font-weight: 750;
    font-stretch: 70%;
  }

  .clock small {
    font-size: 0.8rem;
    color: var(--on-bar-soft);
  }

  .track {
    position: relative;
    flex: 1;
    min-width: 6rem;
    height: 2.6rem;
  }

  .blocks {
    display: flex;
    gap: 2px;
    height: 100%;
  }

  .block {
    flex-basis: 0;
    min-width: 0;
    display: grid;
    place-items: center;
    overflow: hidden;
    background: var(--bar-raised);
    font-size: 0.87rem;
    font-weight: 700;
    font-stretch: 75%;
  }

  .block:first-child {
    border-radius: var(--radius) 0 0 var(--radius);
  }

  .block:last-child {
    border-radius: 0 var(--radius) var(--radius) 0;
  }

  .block.selected {
    background: var(--accent);
  }

  .block.wait {
    background: repeating-linear-gradient(
      135deg,
      var(--bar-raised) 0 5px,
      transparent 5px 9px
    );
    color: var(--on-bar-soft);
  }

  .head {
    position: absolute;
    top: -3px;
    bottom: -3px;
    width: 3px;
    margin-left: -1.5px;
    border-radius: 2px;
    background: var(--on-bar);
    pointer-events: none;
  }

  input[type="range"] {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    opacity: 0;
    cursor: pointer;
  }

  .track:focus-within {
    outline: 2px solid var(--on-bar);
    outline-offset: 3px;
    border-radius: var(--radius);
  }
</style>
