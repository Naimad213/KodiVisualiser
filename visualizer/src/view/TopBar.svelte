<script lang="ts">
  import { Code, FolderOpen, Redo2, Save, Undo2 } from "@lucide/svelte";
  import { useApp } from "./app.svelte";
  import ConnectionBlock from "./ConnectionBlock.svelte";
  import ExportDialog from "./ExportDialog.svelte";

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
  <h1>Kodi<span>Visualizer</span></h1>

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
      <Code size={16} aria-hidden="true" /> Export code
    </button>
    <button class="btn icon" onclick={() => app.project.undo()} disabled={!app.project.canUndo} aria-label="Undo" title="Undo (Ctrl+Z)">
      <Undo2 size={16} aria-hidden="true" />
    </button>
    <button class="btn icon" onclick={() => app.project.redo()} disabled={!app.project.canRedo} aria-label="Redo" title="Redo (Ctrl+Y)">
      <Redo2 size={16} aria-hidden="true" />
    </button>
    <input bind:this={picker} type="file" accept=".pp,.json" onchange={chosen} hidden />
  </div>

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
    gap: 0.5rem 1.25rem;
    padding: 0.55rem 0.9rem;
    background: var(--bar);
    color: var(--on-bar);
  }

  h1 {
    font-size: 1.2rem;
    font-weight: 800;
    font-stretch: 112%;
    letter-spacing: -0.01em;
  }

  h1 span {
    font-weight: 350;
    color: var(--on-bar-soft);
  }

  .group {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
    margin-right: auto;
  }

  .name input {
    width: 10rem;
  }

  .dirty {
    min-width: 4.2rem;
    font-size: 0.87rem;
    color: var(--warn);
  }
</style>
