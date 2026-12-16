<script lang="ts">
  import { Check, LoaderCircle, Undo2 } from "@lucide/svelte";
  import type { ConfigField, WireValue } from "../protocol/messages";
  import { editToSend } from "../protocol/values";
  import { useApp } from "./app.svelte";

  let { field }: { field: ConfigField } = $props();

  const app = useApp();
  const link = app.link;

  const value = $derived(link.values.get(field.id) ?? null);
  const status = $derived(link.statuses.get(field.id));
  const live = $derived(link.state === "live");
  const name = $derived(field.path.join("."));

  const text = (v: WireValue) => (v === null ? "" : String(v));
  /** What is being typed, or null while the box shows the robot's value. */
  let draft = $state<string | null>(null);

  function send(next: Exclude<WireValue, null>) {
    if (next !== value) link.patch(field.id, next);
    else link.clearStatus(field.id);
  }

  function commit() {
    // Nothing was typed, so a null value must not turn into an empty string.
    if (draft === null) return;
    const edit = editToSend(field, draft, value);
    draft = null;
    if (!edit) link.clearStatus(field.id);
    else if (edit.ok) link.patch(field.id, edit.value);
    else link.reject(field.id, edit.message);
  }

  function keys(event: KeyboardEvent) {
    if (event.key === "Enter") commit();
    else if (event.key === "Escape") {
      draft = null;
      link.clearStatus(field.id);
    }
  }

  const pendingValue = $derived(status?.kind === "pending");

  /** The value first seen from this robot, if the field has been edited since. */
  const first = $derived(link.initial.get(field.id));
  const edited = $derived(first !== undefined && first !== value);
  /** The protocol cannot send null, so a value that started as null cannot be put back from here. */
  const canReset = $derived(first !== undefined && first !== null);
  const reset = () => {
    if (first !== undefined && first !== null) link.patch(field.id, first);
  };
</script>

<div class="field" class:rejected={status?.kind === "error"}>
  <div class="name">
    <label for="config-{field.id}">{name}<small>{field.type}</small></label>
    {#if edited}
      <button
        class="reset"
        disabled={!live || pendingValue || !canReset}
        title={canReset ? `Back to ${first}` : "It started as null, which the app cannot send"}
        aria-label={canReset ? `Reset ${name} to ${first}` : `${name} started as null and cannot be reset here`}
        onclick={reset}
      >
        <Undo2 size={14} aria-hidden="true" />
      </button>
    {/if}
  </div>

  <div class="control">
    {#if field.type === "boolean"}
      <button
        id="config-{field.id}"
        role="switch"
        aria-checked={value === true}
        class="switch"
        disabled={!live || pendingValue}
        onclick={() => send(value !== true)}
      >
        <span class="knob" aria-hidden="true"></span>
        {value === true ? "true" : value === false ? "false" : "null"}
      </button>
    {:else if field.type === "enum"}
      <select
        id="config-{field.id}"
        value={text(value)}
        disabled={!live || pendingValue}
        onchange={(e) => send(e.currentTarget.value)}
      >
        {#if value === null}<option value="" disabled>null</option>{/if}
        {#each field.options ?? [] as option (option)}
          <option value={option}>{option}</option>
        {/each}
      </select>
    {:else}
      <input
        id="config-{field.id}"
        class:numeric={field.type !== "string"}
        value={draft ?? text(value)}
        placeholder={value === null ? "null" : ""}
        inputmode={field.type === "string" ? "text" : "decimal"}
        autocomplete="off"
        spellcheck="false"
        disabled={!live}
        aria-invalid={status?.kind === "error"}
        aria-describedby="status-{field.id}"
        oninput={(e) => (draft = e.currentTarget.value)}
        onblur={commit}
        onkeydown={keys}
      />
    {/if}
  </div>

  <span class="mark" id="status-{field.id}" aria-live="polite">
    {#if status?.kind === "pending"}
      <span class="spin"><LoaderCircle size={15} aria-hidden="true" /></span>
      <span class="visually-hidden">Sending</span>
    {:else if status?.kind === "saved"}
      <span class="ok"><Check size={16} aria-hidden="true" /></span>
      <span class="visually-hidden">Saved on the robot</span>
    {:else if status?.kind === "error"}
      <span class="visually-hidden">Not saved</span>
    {/if}
  </span>

  {#if status?.kind === "error"}
    <p class="why" role="alert">{status.message} The robot still has {value === null ? "null" : String(value)}.</p>
  {/if}
</div>

<style>
  .field {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 10.5rem 1.2rem;
    align-items: center;
    gap: 0.1rem 0.45rem;
    padding: 0.25rem 0.9rem;
  }

  .field.rejected {
    background: var(--bad-soft);
  }

  .name {
    display: flex;
    align-items: center;
    gap: 0.3rem;
    min-width: 0;
  }

  label {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .reset {
    display: inline-grid;
    flex: none;
    place-items: center;
    width: 1.5rem;
    height: 1.5rem;
    padding: 0;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    background: var(--panel);
    color: var(--accent);
    cursor: pointer;
  }

  .reset:hover:not(:disabled) {
    background: var(--accent-soft);
  }

  .reset:disabled {
    cursor: not-allowed;
    color: var(--ink-soft);
  }

  small {
    display: inline-block;
    margin-left: 0.4rem;
    font-size: 0.73rem;
    color: var(--ink-soft);
  }

  .control :is(input, select) {
    width: 100%;
    /* Long numbers and constant names have to fit. */
    font-size: 0.93rem;
  }

  input[aria-invalid="true"] {
    border-color: var(--bad);
  }

  .switch {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    width: 100%;
    height: var(--control);
    padding: 0 0.4rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    background: var(--panel);
    cursor: pointer;
  }

  .switch:disabled {
    cursor: not-allowed;
    color: var(--ink-soft);
    border-color: var(--line);
  }

  .knob {
    position: relative;
    width: 2rem;
    height: 1.1rem;
    border-radius: 1rem;
    background: var(--line-strong);
    transition: background-color 150ms ease-out;
  }

  .knob::after {
    content: "";
    position: absolute;
    top: 2px;
    left: 2px;
    width: calc(1.1rem - 4px);
    height: calc(1.1rem - 4px);
    border-radius: 50%;
    background: var(--panel);
    transition: translate 150ms ease-out;
  }

  .switch[aria-checked="true"] .knob {
    background: var(--accent);
  }

  .switch[aria-checked="true"] .knob::after {
    translate: 0.9rem 0;
  }

  .mark {
    display: grid;
    place-items: center;
  }

  .ok {
    color: var(--live-ink);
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

  .why {
    grid-column: 1 / -1;
    font-size: 0.87rem;
    color: var(--bad);
  }
</style>
