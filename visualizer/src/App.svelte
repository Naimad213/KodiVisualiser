<!--
MOD LOG
- 2026-12-28 | 95848eb | pre-release | inside, shortcut: allow Ctrl+Z/Y undo/redo while buttons have focus.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import { AppState, provideApp } from "./view/app.svelte";
  import Field from "./view/Field.svelte";
  import OpModeBar from "./view/OpModeBar.svelte";
  import PlaybackBar from "./view/PlaybackBar.svelte";
  import SidePanel from "./view/SidePanel.svelte";
  import TopBar from "./view/TopBar.svelte";

  const app = new AppState();
  provideApp(app);

  onMount(() => {
    app.start();
    return () => app.link.disconnect();
  });

  const inside = (target: EventTarget | null, selector: string) =>
    target instanceof HTMLElement && target.closest(selector) !== null;

  function shortcut(event: KeyboardEvent) {
    const command = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (command && key === "s") {
      event.preventDefault();
      app.save();
      return;
    }
    // These have an undo of their own; a focused button, such as Import, has not.
    if (inside(event.target, "input, select, textarea, dialog")) return;
    if (command && (key === "y" || (key === "z" && event.shiftKey))) {
      event.preventDefault();
      app.project.redo();
    } else if (command && key === "z") {
      event.preventDefault();
      app.project.undo();
    } else if (key === " " && !inside(event.target, "button, summary")) {
      event.preventDefault();
      app.playback.toggle();
    }
  }

  function beforeLeave(event: BeforeUnloadEvent) {
    if (app.project.dirty) event.preventDefault();
  }
</script>

<svelte:window onkeydown={shortcut} onbeforeunload={beforeLeave} />

<div class="shell">
  <div class="slot-top"><TopBar /></div>
  <div class="slot-ops"><OpModeBar /></div>
  <main class="stage" aria-label="Field">
    <Field />
  </main>
  <div class="slot-play"><PlaybackBar /></div>
  <div class="slot-side"><SidePanel /></div>
</div>

<style>
  .shell {
    display: grid;
    height: 100dvh;
    grid-template-columns: minmax(0, 1fr) 24rem;
    grid-template-rows: auto auto minmax(0, 1fr) auto;
    grid-template-areas:
      "top top"
      "ops side"
      "stage side"
      "play side";
  }

  .slot-top {
    grid-area: top;
    min-width: 0;
  }

  .slot-ops {
    grid-area: ops;
    min-width: 0;
  }

  .stage {
    grid-area: stage;
    min-width: 0;
    min-height: 0;
  }

  .slot-play {
    grid-area: play;
    min-width: 0;
  }

  .slot-side {
    grid-area: side;
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }

  @media (max-width: 1100px) {
    .shell {
      grid-template-columns: minmax(0, 1fr) 21rem;
    }
  }

  /* Tablet portrait: the panel goes under the field. */
  @media (max-width: 880px) {
    .shell {
      height: auto;
      min-height: 100dvh;
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto auto 70vw auto auto;
      grid-template-areas: "top" "ops" "stage" "play" "side";
    }
  }
</style>
