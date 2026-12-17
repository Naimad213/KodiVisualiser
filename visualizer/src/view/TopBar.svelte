<script lang="ts">
  import { Code, FolderOpen, Monitor, Moon, Redo2, Save, Sun, Undo2 } from "@lucide/svelte";
  import wordmark from "../brand/kodikas-wordmark.svg";
  import { useApp } from "./app.svelte";
  import ConnectionBlock from "./ConnectionBlock.svelte";
  import ExportDialog from "./ExportDialog.svelte";
  import { nextMode, theme } from "./theme.svelte";

  const app = useApp();
  let picker: HTMLInputElement;
  let exporting = $state(false);

  function chosen() {
    const file = picker.files?.[0];
    if (file) void app.open(file);
    picker.value = "";
  }

  function openFile() {
    if (app.project.dirty && !confirm("Open another file? Unsaved changes will be lost.")) {
      return;
    }
    picker.click();
  }
</script>

<header class="bar on-bar">
  <h1>
    <img src={wordmark} alt="Kodikas Robotics" width="510" height="119" />
    <span>Visualizer</span>
  </h1>

  <div class="group">
    <label class="name">
      <span class="visually-hidden">File name</span>
      <input bind:value={app.fileName} spellcheck="false" autocomplete="off" />
    </label>
    <span class="dirty" aria-live="polite">{app.project.dirty ? "Unsaved" : ""}</span>
    <button class="btn" onclick={openFile}>
      <FolderOpen size={16} aria-hidden="true" /> Open
    </button>
    <button class="btn" onclick={() => app.save()}>
      <Save size={16} aria-hidden="true" /> Save
    </button>
    <button class="btn" onclick={() => (exporting = true)}>
      <Code size={16} aria-hidden="true" /> Export
    </button>
    <button class="btn icon" onclick={() => app.project.undo()} disabled={!app.project.canUndo} aria-label="Undo" title="Undo (Ctrl+Z)">
      <Undo2 size={16} aria-hidden="true" />
    </button>
    <button class="btn icon" onclick={() => app.project.redo()} disabled={!app.project.canRedo} aria-label="Redo" title="Redo (Ctrl+Y)">
      <Redo2 size={16} aria-hidden="true" />
    </button>
    <input bind:this={picker} type="file" accept=".json" onchange={chosen} hidden />
  </div>

  <button
    class="btn icon"
    onclick={() => theme.cycle()}
    aria-label="Theme: {theme.mode}. Switch to {nextMode(theme.mode)}."
    title="Theme: {theme.mode}"
  >
    {#if theme.mode === "light"}
      <Sun size={16} aria-hidden="true" />
    {:else if theme.mode === "dark"}
      <Moon size={16} aria-hidden="true" />
    {:else}
      <Monitor size={16} aria-hidden="true" />
    {/if}
  </button>

  <ConnectionBlock />
</header>

{#if exporting}
  <ExportDialog onclose={() => (exporting = false)} />
{/if}

<style>
  .bar {
    grid-area: top;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.9rem;
    padding: 0.6rem 0.75rem;
    background: var(--bar);
    border-bottom: 4px solid var(--lime);
    color: var(--on-bar);
  }

  h1 {
    display: flex;
    align-items: flex-end;
    gap: 0.5rem;
  }

  img {
    display: block;
    width: auto;
    height: 2.5rem;
  }

  h1 span {
    font-family: var(--display);
    font-size: 1.05rem;
    font-weight: 400;
    line-height: 1;
  }

  .group {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
    margin-right: auto;
  }

  .name input {
    width: 7.5rem;
  }

  .dirty:empty {
    display: none;
  }

  .dirty:not(:empty) {
    padding: 0.1rem 0.5rem;
    border-radius: var(--radius);
    background: var(--lime);
    color: var(--on-lime);
    font-size: 0.8rem;
    font-weight: 700;
    text-align: center;
  }
</style>
