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

  function typing(target: EventTarget | null): boolean {
    return (
      target instanceof HTMLElement &&
      target.closest("input, select, textarea, button, dialog") !== null
    );
  }

  function shortcut(event: KeyboardEvent) {
    const command = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (command && key === "s") {
      event.preventDefault();
      app.save();
      return;
    }
    if (typing(event.target)) return;
    if (command && (key === "y" || (key === "z" && event.shiftKey))) {
      event.preventDefault();
      app.project.redo();
    } else if (command && key === "z") {
      event.preventDefault();
      app.project.undo();
    } else if (key === " ") {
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
  <TopBar />
  <OpModeBar />
  <main class="stage" aria-label="Field">
    <Field />
  </main>
  <PlaybackBar />
  <SidePanel />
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

  .stage {
    grid-area: stage;
    min-width: 0;
    min-height: 0;
  }

  @media (max-width: 1100px) {
    .shell {
      grid-template-columns: minmax(0, 1fr) 20rem;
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
