<!--
MOD LOG
- 2027-01-01 | pre-release | pre-release | problem: a box of its own with a close button, so it can stay in view on a narrow screen.
- 2027-01-01 | pre-release | pre-release | .problem, .state.mismatch: fixed to the bottom up to 880 px, readable close button and dark "Wrong version".
-->
<script lang="ts">
  import { CircleAlert, CircleCheck, CircleOff, LoaderCircle, X } from "@lucide/svelte";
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

  let address: HTMLInputElement;

  function closeProblem() {
    link.problem = null;
    // The close button goes away, so the focus needs a place.
    address.focus({ preventScroll: true });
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
    <input bind:this={address} bind:value={app.address} spellcheck="false" autocomplete="off" />
  </label>
  {#if link.state === "off" || link.state === "mismatch"}
    <button class="btn primary">Connect</button>
  {:else}
    <button type="button" class="btn" onclick={() => link.disconnect()}>Disconnect</button>
  {/if}
  {#if link.problem}
    <div class="problem">
      <p role="alert">{link.problem}</p>
      <button type="button" class="btn icon quiet" onclick={closeProblem} aria-label="Close this message">
        <X size={16} aria-hidden="true" />
      </button>
    </div>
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
    color: var(--on-accent);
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
    display: flex;
    align-items: flex-start;
    gap: 0.25rem;
    min-width: 0;
    max-width: 40rem;
    padding-left: 0.6rem;
    border-radius: var(--radius);
    background: var(--bad-soft);
    color: var(--bad);
    font-size: 0.87rem;
    font-weight: 700;
  }

  /* One line of text is as tall as the button next to it. */
  .problem p {
    flex: 1;
    min-width: 0;
    padding-block: calc((var(--control) - 1.45em) / 2);
    overflow-wrap: anywhere;
  }

  /* The bar's own button colours are for magenta. */
  .problem .btn {
    flex: none;
    background: transparent;
    color: inherit;
  }

  .problem .btn:hover:not(:disabled),
  .problem .btn:active:not(:disabled) {
    background: var(--bad);
    color: var(--on-accent);
  }

  .problem .btn:focus-visible {
    outline-color: var(--ink);
    outline-offset: -2px;
  }

  /* The page scrolls here, so the top bar may be out of view. */
  @media (max-width: 880px) {
    .problem {
      position: fixed;
      right: 0.75rem;
      bottom: max(0.75rem, env(safe-area-inset-bottom));
      left: 0.75rem;
      z-index: 2;
      max-width: none;
      border: 1px solid var(--bad);
    }
  }
</style>
