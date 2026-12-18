<script lang="ts">
  import { CircleAlert, CircleCheck, CircleOff, LoaderCircle } from "@lucide/svelte";
  import { useApp } from "./app.svelte";

  const app = useApp();
  const link = app.link;

  const label = $derived(
    {
      off: "Not connected",
      connecting: "Connecting",
      live: "Live",
      waiting: "Reconnecting",
      mismatch: "Wrong version",
    }[link.state],
  );

  function submit(event: SubmitEvent) {
    event.preventDefault();
    app.connect();
  }
</script>

<form class="connection" onsubmit={submit} aria-label="Robot connection">
  <div class="state {link.state}" role="status">
    {#if link.state === "live"}
      <CircleCheck size={17} aria-hidden="true" />
    {:else if link.state === "mismatch"}
      <CircleAlert size={17} aria-hidden="true" />
    {:else if link.state === "off"}
      <CircleOff size={17} aria-hidden="true" />
    {:else}
      <span class="spin"><LoaderCircle size={17} aria-hidden="true" /></span>
    {/if}
    <strong>{label}</strong>
    <span class="latency">
      {link.state === "live" && link.latencyMs !== null ? `${link.latencyMs} ms` : ""}
    </span>
  </div>
  <label>
    <span class="visually-hidden">Robot address</span>
    <input bind:value={app.address} spellcheck="false" autocomplete="off" />
  </label>
  {#if link.state === "off" || link.state === "mismatch"}
    <button class="btn primary">Connect</button>
  {:else}
    <button type="button" class="btn" onclick={() => link.disconnect()}>Disconnect</button>
  {/if}
  {#if link.problem}
    <p class="problem" role="alert">{link.problem}</p>
  {/if}
</form>

<style>
  .connection {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    margin-left: auto;
    gap: 0.4rem;
  }

  .state {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    min-width: 8.5rem;
    height: var(--control);
    padding: 0 0.55rem;
    border-radius: var(--radius);
    background: var(--bar-raised);
    color: var(--on-bar);
  }

  .state strong {
    font-size: 0.78rem;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    line-height: 1;
    white-space: nowrap;
  }

  .state.live {
    background: var(--lime);
    color: var(--on-lime);
  }

  .state.waiting,
  .state.connecting {
    color: var(--lime);
  }

  .state.mismatch {
    background: var(--bad);
  }

  .latency {
    margin-left: auto;
    font-size: 0.87rem;
    font-variant-numeric: tabular-nums;
  }

  .spin {
    display: inline-flex;
    animation: spin 1.1s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  input {
    width: 9.25rem;
  }

  /* White on the brand magenta is too faint for small text, so it gets a card. */
  .problem {
    margin-left: auto;
    padding: 0.15rem 0.5rem;
    border-radius: var(--radius);
    background: var(--bad-soft);
    color: var(--bad);
    font-size: 0.87rem;
    font-weight: 700;
  }
</style>
