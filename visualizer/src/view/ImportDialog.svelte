<!--
MOD LOG
- 2026-12-28 | 95848eb | pre-release | ImportDialog: add modal to paste Java code and import parsed path.
- 2026-12-28 | 6caa45f | pre-release | ImportDialog: preview start pose, waypoints, and control-flow warnings before import.
- 2027-01-01 | pre-release | pre-release | textarea placeholder (L55): update placeholder from follower.goTo(...) to bot.kodiPursuit.goTo(...).
-->
<script lang="ts">
  import { CircleAlert, CircleCheck, FileInput, TriangleAlert, X } from "@lucide/svelte";
  import { importJava } from "../planner/importJava";
  import { useApp } from "./app.svelte";

  let { onclose }: { onclose: () => void } = $props();

  const app = useApp();
  let dialog: HTMLDialogElement;
  let code = $state("");

  const result = $derived(code.trim() ? importJava(code) : null);
  const found = $derived.by(() => {
    if (!result) return "Nothing pasted yet.";
    if (!result.ok) return result.error;
    const count = result.waypoints.length;
    const start = result.start ? "and a start pose" : "and no start pose, so the plan keeps its own";
    return `Found ${count} ${count === 1 ? "waypoint" : "waypoints"} ${start}.`;
  });

  /** As in the waypoint list of the plan. */
  const pose = (x: number, y: number, heading: number | null) =>
    `${x}, ${y}, ${heading === null ? "keep" : `${heading}°`}`;

  $effect(() => dialog.showModal());

  function submit() {
    if (!result?.ok) return;
    app.importPath(result);
    dialog.close();
  }
</script>

<dialog bind:this={dialog} {onclose} aria-labelledby="import-title">
  <header>
    <h2 id="import-title">Import code</h2>
    <button class="btn icon quiet" onclick={() => dialog.close()} aria-label="Close">
      <X size={17} aria-hidden="true" />
    </button>
  </header>

  <div class="body">
    <label for="import-code">Java with goTo calls</label>
    <!-- svelte-ignore a11y_autofocus -->
    <textarea
      id="import-code"
      bind:value={code}
      aria-describedby="import-found import-warnings import-note"
      aria-invalid={result?.ok === false}
      placeholder={"bot.kodiPursuit.goTo(600, 600, 90)\n        .goTo(0, 1200)\n        .execute();"}
      rows="14"
      spellcheck="false"
      autocomplete="off"
      autocapitalize="off"
      wrap="off"
      autofocus
    ></textarea>
    <p id="import-found" class="found" class:bad={result?.ok === false} role="status">
      {#if result?.ok}
        <CircleCheck size={16} aria-hidden="true" />
      {:else if result}
        <CircleAlert size={16} aria-hidden="true" />
      {/if}
      <span>{found}</span>
    </p>
    <div id="import-warnings" role="status">
      {#if result?.ok && result.warnings.length > 0}
        <div class="warnings">
          <p><TriangleAlert size={16} aria-hidden="true" /> <strong>Check before you import</strong></p>
          <ul>
            {#each result.warnings as warning, index (index)}
              <li>{warning}</li>
            {/each}
          </ul>
        </div>
      {/if}
    </div>
    {#if result?.ok}
      {@const start = result.start ?? app.project.doc.start}
      <p class="start">Start: {pose(start.x, start.y, start.heading)}{result.start ? "" : " (from the plan)"}</p>
      <ol class="points" aria-label="Waypoints found">
        {#each result.waypoints as { x, y, heading }, index (index)}
          <li>{index + 1}: {pose(x, y, heading)}</li>
        {/each}
      </ol>
    {/if}
    <p id="import-note" class="hint">Importing replaces your waypoints. Undo brings them back.</p>
  </div>

  <footer>
    <button class="btn" onclick={() => dialog.close()}>Cancel</button>
    <button class="btn primary" onclick={submit} disabled={!result?.ok}>
      <FileInput size={16} aria-hidden="true" /> Import
    </button>
  </footer>
</dialog>

<style>
  dialog {
    width: min(52rem, calc(100vw - 2rem));
    max-height: calc(100dvh - 2rem);
    padding: 0;
    border: 0;
    border-radius: 10px;
    background: var(--panel);
    color: var(--ink);
    box-shadow: 0 18px 50px rgb(28 27 24 / 0.35);
  }

  dialog[open] {
    display: flex;
    flex-direction: column;
  }

  dialog::backdrop {
    background: rgb(43 42 42 / 0.6);
  }

  header,
  footer {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.75rem 1rem;
  }

  header {
    justify-content: space-between;
    border-bottom: 1px solid var(--line);
  }

  footer {
    justify-content: flex-end;
    border-top: 1px solid var(--line);
  }

  .body {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
    min-height: 0;
    overflow: auto;
    padding: 0.75rem 1rem;
  }

  label {
    font-weight: 700;
  }

  textarea {
    flex: 1;
    min-height: 8rem;
    padding: 0.75rem;
    background: var(--ground);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    caret-color: var(--accent);
    color: inherit;
    font-family: monospace;
    font-size: 0.82rem;
    line-height: 1.5;
    resize: none;
    tab-size: 4;
  }

  textarea::placeholder {
    color: var(--ink-soft);
  }

  .found {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    font-weight: 650;
    overflow-wrap: anywhere;
  }

  .found.bad {
    color: var(--bad);
  }

  .found > :global(svg),
  .warnings :global(svg) {
    flex: none;
  }

  .warnings {
    padding: 0.5rem 0.6rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    background: var(--ground);
    overflow-wrap: anywhere;
  }

  .warnings p {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }

  .warnings ul {
    max-height: 9rem;
    overflow: auto;
    padding-left: 1.3rem;
    list-style: disc;
  }

  .start,
  .points {
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }

  .points {
    flex: none;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr));
    gap: 0.1rem 0.8rem;
    max-height: 6.5rem;
    overflow: auto;
    padding: 0.4rem 0.6rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
  }
</style>
