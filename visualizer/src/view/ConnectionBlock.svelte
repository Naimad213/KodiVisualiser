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
    min-width: 11.5rem;
    height: var(--control);
    padding: 0 0.6rem;
    border-radius: var(--radius);
    background: oklch(0.23 0.09 278);
    color: var(--on-bar-soft);
  }

  .state strong {
    font-weight: 650;
  }

  .state.live {
    background: var(--live);
    color: oklch(0.17 0.05 152);
  }

  .state.waiting,
  .state.connecting {
    color: var(--warn);
  }

  .state.mismatch {
    background: var(--bad);
    color: var(--on-bar);
  }

  .latency {
    margin-left: auto;
    font-stretch: 80%;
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
    width: 12.5rem;
  }

  .problem {
    flex-basis: 100%;
    text-align: right;
    font-size: 0.87rem;
    color: var(--warn);
  }
</style>
