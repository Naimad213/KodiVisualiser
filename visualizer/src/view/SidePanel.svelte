<script lang="ts">
  import ConfigTab from "./ConfigTab.svelte";
  import PathTab from "./PathTab.svelte";
  import TelemetryTab from "./TelemetryTab.svelte";

  const tabs = ["Path", "Config", "Telemetry"] as const;
  let active = $state<(typeof tabs)[number]>("Path");
  const buttons: HTMLButtonElement[] = [];

  function arrows(event: KeyboardEvent, index: number) {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = (index + step + tabs.length) % tabs.length;
    active = tabs[next];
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
        onclick={() => (active = tab)}
        onkeydown={(e) => arrows(e, index)}
      >
        {tab}
      </button>
    {/each}
  </div>

  <div class="body" role="tabpanel" id="panel-{active}" aria-labelledby="tab-{active}">
    {#if active === "Path"}
      <PathTab />
    {:else if active === "Config"}
      <ConfigTab />
    {:else}
      <TelemetryTab />
    {/if}
  </div>
</aside>

<style>
  .panel {
    grid-area: side;
    display: flex;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
    background: var(--panel);
    border-left: 1px solid var(--line);
  }

  .tabs {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    border-bottom: 1px solid var(--line);
  }

  .tabs button {
    min-height: 2.75rem;
    border: 0;
    background: var(--ground);
    color: var(--ink-soft);
    font-family: var(--display);
    font-size: 1.2rem;
    cursor: pointer;
  }

  .tabs button:hover {
    color: var(--ink);
    background: var(--accent-soft);
  }

  .tabs button[aria-selected="true"] {
    background: var(--magenta-deep);
    color: var(--on-accent);
  }

  .tabs button:focus-visible {
    outline-offset: -4px;
  }

  .tabs button[aria-selected="true"]:focus-visible {
    outline-color: var(--on-accent);
  }

  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
</style>
