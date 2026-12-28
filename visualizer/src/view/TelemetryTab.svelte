<!--
MOD LOG
- 2026-12-28 | 2190e6c | pre-release | script, template: use whole and tidyValue, round heading before wrap.
-->
<script lang="ts">
  import mark from "../brand/kodikas-mark-magenta.svg";
  import { tidyValue, whole } from "../live/format";
  import { useApp } from "./app.svelte";

  const app = useApp();
  const link = app.link;

  let now = $state(performance.now());
  $effect(() => {
    const timer = setInterval(() => (now = performance.now()), 500);
    return () => clearInterval(timer);
  });

  const age = $derived(
    link.lastTelemetry === null ? null : Math.max(0, Math.floor((now - link.lastTelemetry) / 1000)),
  );
  const fresh = $derived(link.state === "live" && age === 0);
  // Rounded before it is wrapped, so 359.7 shows as 0 and not 360.
  const degrees = $derived(
    link.pose ? ((Math.round((link.pose.heading * 180) / Math.PI) % 360) + 360) % 360 : null,
  );
</script>

<section class="pose" class:stale={!fresh}>
  <p class="status" role="status">
    {#if age === null}
      No telemetry yet
    {:else if fresh}
      Receiving from the robot
    {:else if link.state !== "live"}
      Disconnected. Last values received.
    {:else}
      Nothing for {age} s. Is an OpMode running?
    {/if}
  </p>
  <dl>
    <div><dt>X (mm)</dt><dd>{link.pose ? whole(link.pose.x) : "-"}</dd></div>
    <div><dt>Y (mm)</dt><dd>{link.pose ? whole(link.pose.y) : "-"}</dd></div>
    <div><dt>Heading (°)</dt><dd>{degrees === null ? "-" : whole(degrees)}</dd></div>
  </dl>
</section>

{#if link.entries.length > 0}
  <table>
    <caption class="visually-hidden">Telemetry values</caption>
    <tbody>
      {#each link.entries as entry (entry.key)}
        <tr>
          <th scope="row">{entry.key}</th>
          <td>{tidyValue(entry.value)}</td>
        </tr>
      {/each}
    </tbody>
  </table>
{:else}
  <div class="empty">
    <img src={mark} alt="" width="29" height="43" />
    <p class="hint">Values your code sends with <code>KodiVisualizer.put</code> show up here.</p>
  </div>
{/if}

<style>
  .pose {
    display: grid;
    gap: 0.5rem;
    padding: 0.9rem;
    background: var(--live-soft);
    border-bottom: 1px solid var(--line);
  }

  .pose.stale {
    background: var(--ground);
  }

  .status {
    font-weight: 650;
    color: var(--live-ink);
  }

  .stale .status {
    color: var(--ink-soft);
  }

  dl {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 0.5rem;
  }

  dt {
    font-size: 0.8rem;
    color: var(--ink-soft);
  }

  dd {
    font-family: var(--display);
    font-size: 2.5rem;
    font-variant-numeric: tabular-nums;
    line-height: 1.05;
  }

  .stale dd {
    color: var(--ink-soft);
  }

  table {
    width: 100%;
    border-collapse: collapse;
  }

  th,
  td {
    padding: 0.4rem 0.9rem;
    border-bottom: 1px solid var(--line);
    vertical-align: top;
    overflow-wrap: anywhere;
  }

  th {
    text-align: left;
    font-weight: 500;
    color: var(--ink-soft);
  }

  td {
    text-align: right;
    font-weight: 650;
    font-variant-numeric: tabular-nums;
    white-space: pre-wrap;
  }

  .empty {
    display: grid;
    justify-items: start;
    gap: 0.5rem;
    padding: 1.25rem 0.9rem;
  }
</style>
