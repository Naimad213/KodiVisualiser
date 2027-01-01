<!--
MOD LOG
- 2027-01-01 | pre-release | pre-release | tabpanel: can take the focus when the control that had it goes away.
- 2027-01-01 | pre-release | pre-release | .body: focus ring inside, so it is not clipped.
-->
<script lang="ts">
  import ConfigTab from "./ConfigTab.svelte";
  import GeometryTab from "./GeometryTab.svelte";
  import PathTab from "./PathTab.svelte";
  import TelemetryTab from "./TelemetryTab.svelte";
  import TuneTab from "./TuneTab.svelte";
  import { TABS as tabs, useApp } from "./app.svelte";

  const app = useApp();
  const active = $derived(app.tab);
  const buttons: HTMLButtonElement[] = [];

  function arrows(event: KeyboardEvent, index: number) {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = (index + step + tabs.length) % tabs.length;
    app.tab = tabs[next];
    buttons[next].focus();
  }
</script>

<aside class="panel">
  <div class="tabs" role="tablist" aria-label="Panel">
    {#each tabs as tab, index (tab)}
      <button
        bind:this={buttons[index]}
        role="tab"
        id="tab-{tab}"
        aria-controls="panel-{tab}"
        aria-selected={active === tab}
        tabindex={active === tab ? 0 : -1}
        onclick={() => (app.tab = tab)}
        onkeydown={(e) => arrows(e, index)}
      >
        {tab}
      </button>
    {/each}
  </div>

  <div class="body" role="tabpanel" tabindex="-1" id="panel-{active}" aria-labelledby="tab-{active}">
    {#if active === "Path"}
      <PathTab />
    {:else if active === "Geometry"}
      <GeometryTab />
    {:else if active === "Tune"}
      <TuneTab />
    {:else if active === "Config"}
      <ConfigTab />
    {:else}
      <TelemetryTab />
    {/if}
  </div>
</aside>

<style>
  .panel {
    position: relative;
    flex: 1;
    display: flex;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
    background: var(--panel);
    border-left: 1px solid var(--line);
  }

  .tabs {
    display: flex;
    background: var(--ground);
    border-bottom: 1px solid var(--line);
  }

  .tabs button {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 2.6rem;
    padding: 0 0.35rem;
    border: 0;
    border-bottom: 2px solid transparent;
    background: transparent;
    color: var(--ink-soft);
    font-size: 0.72rem;
    font-weight: 700;
    letter-spacing: 0.01em;
    text-transform: uppercase;
    white-space: nowrap;
    cursor: pointer;
    transition:
      color 150ms ease-out,
      background-color 150ms ease-out,
      border-color 150ms ease-out;
  }

  .tabs button:hover {
    color: var(--ink);
    background: var(--accent-soft);
  }

  .tabs button[aria-selected="true"] {
    background: var(--panel);
    color: var(--accent);
    border-bottom-color: var(--accent);
  }

  .tabs button:focus-visible {
    outline-offset: -4px;
  }

  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  /* Its focus ring, inside so the window does not clip it, and above the search field that sticks to the top. */
  .body:focus-visible {
    outline: none;
  }

  .panel:has(> .body:focus-visible)::after {
    content: "";
    position: absolute;
    /* Below the tabs and their border. */
    inset: calc(2.6rem + 1px) 0 0;
    z-index: 2;
    outline: 2px solid var(--ink);
    outline-offset: -2px;
    pointer-events: none;
  }
</style>
