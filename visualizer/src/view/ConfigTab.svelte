<!--
MOD LOG
- 2026-12-28 | c160190 | pre-release | savedCard, copy: show persisted browser edits with copy, reapply, and clear controls.
- 2026-12-28 | 6caa45f | pre-release | offer, reapply, cancelReapply, savedCard: preview diff and require two-step confirm before resend.
- 2027-01-01 | pre-release | pre-release | card, rows, gone, canUndo, copy, twoStep: one card with every saved or changed value as code for setConstants(), instead of two; Clear asks first, like Re-apply.
- 2027-01-01 | pre-release | pre-release | .reapply, .changes: the list to send again set apart from the code.
- 2027-01-01 | pre-release | pre-release | shownJava, selecting, copy: the code box keeps its text while some of it is selected, and says when that is not the newest.
- 2027-01-01 | pre-release | pre-release | canUndo, copy: check link.editOf for type match on undo and clear copied timer on repeat clicks.
-->
<script lang="ts">
  import { flushSync, tick } from "svelte";
  import { ChevronRight, Copy, RotateCw, Send, Trash2, Undo2 } from "@lucide/svelte";
  import { socketUrl } from "../live/address";
  import { planReapply } from "../live/savedEdits";
  import { useApp } from "./app.svelte";
  import mark from "../brand/kodikas-mark-magenta.svg";
  import ConfigField from "./ConfigField.svelte";

  const app = useApp();
  const link = app.link;

  /** The tallest the code gets before it scrolls, in lines. */
  const MAX_LINES = 16;

  const rows = $derived(link.currentValues);
  const java = $derived(link.setupJava);
  const live = $derived(link.state === "live");
  /** Whether the browser let us copy, for a moment after the click. */
  let copied = $state<{ ok: boolean } | null>(null);
  let copiedTimer: ReturnType<typeof setTimeout> | null = null;
  $effect(() => () => {
    if (copiedTimer) clearTimeout(copiedTimer);
  });

  // Until the first connect, the saved edits are those of the address at the top.
  $effect(() => {
    const url = socketUrl(app.address);
    if (url) link.showSavedEdits(url);
  });

  const plan = $derived(planReapply(link.savedEdits, link.groups, link.values));
  /** Rows whose field the robot's code no longer has, or that it can no longer hold. */
  const gone = $derived(
    live && link.groups.length > 0
      ? plan.missing.length + rows.filter((row) => row.byRobot && !link.values.has(row.id)).length
      : 0,
  );
  /** Null cannot be sent, so an edit of a value that started as null stays. */
  const canUndo = $derived(
    live &&
      rows.some((row) => {
        const e = link.editOf(row.id);
        return e !== undefined && e.first !== null;
      }),
  );

  /** What the user sees before sending. Confirming holds only for exactly this. */
  const sendOffer = $derived(
    JSON.stringify(["send", link.state, plan.send.map(({ edit, now, saved }) => [edit.id, now, saved])]),
  );
  /** The same for deleting. Without the robot's own numbers, which may change faster than anyone can confirm. */
  const clearOffer = $derived(
    JSON.stringify(["clear", link.state, rows.map((row) => [row.id, row.byRobot ? null : row.value])]),
  );
  /** The offer that waits for its second click; one at a time. */
  let confirming = $state<string | null>(null);
  const sending = $derived(confirming === sendOffer);
  const clearing = $derived(confirming === clearOffer);
  // Forget it for good, so it does not come back when the old values do.
  $effect(() => {
    if (!sending && !clearing) confirming = null;
  });
  let reapplyButton = $state<HTMLButtonElement>();
  let clearButton = $state<HTMLButtonElement>();

  /** The first click only asks. */
  function twoStep(event: MouseEvent, offer: string, run: () => void) {
    if (confirming !== offer) {
      confirming = offer;
      return;
    }
    // The second half of a double-click is not an answer.
    if (event.detail > 1) return;
    confirming = null;
    run();
  }

  function reapply() {
    for (const { edit } of plan.send) link.patch(edit.id, edit.value);
  }

  function cancel(button: HTMLButtonElement | undefined) {
    confirming = null;
    // The Cancel button goes away, so the focus needs a place.
    button?.focus();
  }

  let card = $state<HTMLElement>();
  let code = $state<HTMLTextAreaElement>();
  let copyButton = $state<HTMLButtonElement>();

  // The robot's answer can take away the button that was just used, or the whole card.
  $effect.pre(() => {
    void [rows, plan, sending, clearing, canUndo];
    const focused = document.activeElement;
    if (!focused || !card?.contains(focused)) return;
    const panel = card.closest<HTMLElement>('[role="tabpanel"]');
    void tick().then(() => {
      if (focused.isConnected && !focused.matches(":disabled")) return;
      // Not if the user has moved on meanwhile.
      if (document.activeElement !== document.body && document.activeElement !== focused) return;
      (copyButton?.isConnected ? copyButton : panel)?.focus();
    });
  });

  /** The code in the box. It stands still while some of it is selected, or a new number would undo the selection. */
  let shownJava = $state("");
  const selecting = () =>
    code !== undefined && document.activeElement === code && code.selectionStart !== code.selectionEnd;

  function showNewest() {
    shownJava = java;
  }

  function selectionGone() {
    showNewest();
    // Ctrl+C would not copy the code any more.
    if (copied?.ok === false) {
      if (copiedTimer) clearTimeout(copiedTimer);
      copiedTimer = null;
      copied = null;
    }
  }

  $effect.pre(() => {
    void java;
    if (!selecting()) showNewest();
  });

  /** The clipboard API needs https; the robot's page is plain http, so fall back to selecting the text. */
  async function copy() {
    let ok = true;
    try {
      await navigator.clipboard.writeText(java);
    } catch {
      // The box may still show older text.
      flushSync(showNewest);
      code?.focus();
      code?.select();
      ok = document.execCommand("copy");
      // Selecting scrolls to the end of the longest line.
      code?.scrollTo(0, 0);
      // Leaving the box lets it follow the values again.
      if (ok) copyButton?.focus();
    }
    copied = { ok };
    if (copiedTimer) clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => {
      copiedTimer = null;
      copied = null;
    }, 2500);
  }

  let search = $state("");
  let closed = $state.raw<ReadonlySet<string>>(new Set());

  function toggleGroup(id: string, currentlyOpen: boolean) {
    const next = new Set(closed);
    if (currentlyOpen) next.add(id);
    else next.delete(id);
    closed = next;
  }

  const shown = $derived.by(() => {
    const wanted = search.trim().toLowerCase();
    if (!wanted) return link.groups;
    return link.groups
      .map((group) => ({
        ...group,
        fields: group.name.toLowerCase().includes(wanted)
          ? group.fields
          : group.fields.filter((field) => field.path.join(".").toLowerCase().includes(wanted)),
      }))
      .filter((group) => group.fields.length > 0);
  });
</script>

<svelte:document
  onselectionchange={() => {
    if (!selecting()) selectionGone();
  }}
/>

{#if link.groups.length > 0}
  <div class="search">
    <label>
      <span class="visually-hidden">Search config values</span>
      <input type="search" bind:value={search} placeholder="Search by class or field" autocomplete="off" />
    </label>
    {#if !live}
      <p class="hint" role="status">Disconnected. These are the last values received.</p>
    {/if}
  </div>
{/if}

<!-- Outside the blocks around it, so a reconnect does not rebuild it under the user's hands. -->
{#if rows.length > 0}
  <section class="changes" aria-labelledby="values-title" bind:this={card}>
    <h2 class="plain" id="values-title">Your values ({rows.length})</h2>
    <p class="hint">
      {#if link.savedEditsStored}Kept in this browser.{:else}This browser could not keep them: they are gone when you close this page.{/if}
      Paste the code into <code>setConstants()</code> in your robot code.
    </p>
    <textarea
      class="code"
      bind:this={code}
      readonly
      wrap="off"
      spellcheck="false"
      rows={Math.min(MAX_LINES, shownJava.split("\n").length)}
      value={shownJava}
      onblur={selectionGone}
      aria-label="Your values as Java code"
    ></textarea>
    {#if rows.some((row) => row.type === "enum")}
      <p class="hint">Enum lines are comments. Finish them by hand.</p>
    {/if}
    {#if gone > 0}
      <p class="hint">{gone} saved {gone === 1 ? "value does" : "values do"} not fit the robot's code any more.</p>
    {/if}
    <div class="row">
      <button class="btn primary" bind:this={copyButton} onclick={copy}>
        <Copy size={15} aria-hidden="true" /> Copy code
      </button>
      <button class="btn" disabled={!canUndo} onclick={() => link.resetEdits()}>
        <Undo2 size={15} aria-hidden="true" /> Undo my edits
      </button>
      <button
        class="btn"
        class:primary={clearing}
        bind:this={clearButton}
        onclick={(event) => twoStep(event, clearOffer, () => link.clearSavedEdits())}
      >
        <Trash2 size={15} aria-hidden="true" />
        {#if clearing}Delete {rows.length} {rows.length === 1 ? "value" : "values"}{:else}Clear{/if}
      </button>
      {#if clearing}
        <button class="btn" onclick={() => cancel(clearButton)}>Cancel</button>
      {/if}
      <span class="hint" role="status">
        {#if copied}{copied.ok ? "Copied." : "Press Ctrl+C to copy the selected text."}{/if}
        {#if shownJava !== java}The values changed. Copy code has the newest.{/if}
      </span>
    </div>

    <!-- Last, so that no other button moves under the mouse when it goes away. -->
    {#if live && plan.send.length > 0}
      <div class="reapply">
        <p id="resend-title">
          The robot has other values for {plan.send.length} of your edits:
        </p>
        <ul class="resend" aria-labelledby="resend-title">
          {#each plan.send as { edit, name, now, saved } (edit.id)}
            <li><strong>{name}</strong> <span>now {now}, saved {saved}</span></li>
          {/each}
        </ul>
        <p class="hint">Another robot with the same address shows these too. Check that this is the right one.</p>
        <div class="row">
          <button
            class="btn"
            class:primary={sending}
            bind:this={reapplyButton}
            onclick={(event) => twoStep(event, sendOffer, reapply)}
          >
            {#if sending}
              <Send size={15} aria-hidden="true" /> Send {plan.send.length} {plan.send.length === 1 ? "value" : "values"}
            {:else}
              <RotateCw size={15} aria-hidden="true" /> Re-apply to robot
            {/if}
          </button>
          {#if sending}
            <button class="btn" onclick={() => cancel(reapplyButton)}>Cancel</button>
          {/if}
        </div>
      </div>
    {/if}
  </section>
{/if}

{#if link.groups.length === 0}
  <div class="empty">
    <img src={mark} alt="" width="29" height="43" />
    {#if live}
      <p>The robot has no <code>@Config</code> values.</p>
      <p class="hint">Add <code>@Config</code> to a class with <code>public static</code> fields that are not <code>final</code>, then deploy again.</p>
    {:else}
      <p>No config values yet.</p>
      <p class="hint">Connect to the robot with the address at the top. Its <code>@Config</code> values appear here.</p>
    {/if}
  </div>
{:else}
  {#each shown as group (group.id)}
    {@const open = search !== "" || !closed.has(group.id)}
    <section>
      <h2>
        <button aria-expanded={open} onclick={() => toggleGroup(group.id, open)} title={group.id}>
          <span class="chevron" class:open><ChevronRight size={16} aria-hidden="true" /></span>
          {group.name}
          <span class="count">{group.fields.length}</span>
        </button>
      </h2>
      {#if open}
        <div class="fields">
          {#each group.fields as field (field.id)}
            <ConfigField {field} />
          {/each}
        </div>
      {/if}
    </section>
  {:else}
    <p class="empty hint">Nothing matches "{search}".</p>
  {/each}
{/if}

<style>
  .empty {
    display: grid;
    gap: 0.5rem;
    padding: 1.25rem 0.9rem;
  }

  img {
    display: block;
  }

  .search {
    position: sticky;
    top: 0;
    z-index: 1;
    display: grid;
    gap: 0.35rem;
    padding: 0.6rem 0.9rem;
    background: var(--panel);
    border-bottom: 1px solid var(--line);
  }

  .search input {
    width: 100%;
  }

  section {
    border-bottom: 1px solid var(--line);
  }

  .changes {
    display: grid;
    gap: 0.45rem;
    padding: 0.7rem 0.9rem;
    background: var(--live-soft);
  }

  .changes,
  .reapply {
    grid-template-columns: minmax(0, 1fr);
  }

  .reapply {
    display: grid;
    gap: 0.45rem;
    margin-top: 0.25rem;
    padding-top: 0.7rem;
    border-top: 1px solid var(--line-strong);
  }

  .changes textarea {
    width: 100%;
    /* Always there, so its height is part of the box and it never covers the last line. */
    overflow-x: scroll;
    resize: vertical;
    padding: 0.4rem 0.5rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    background: var(--panel);
    font-family: ui-monospace, Consolas, monospace;
    font-size: 0.82rem;
  }

  .resend {
    display: grid;
    gap: 0.15rem;
    max-height: 9rem;
    overflow: auto;
    padding: 0.4rem 0.5rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    background: var(--panel);
    font-size: 0.87rem;
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }

  .changes .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
  }

  h2.plain {
    font-family: var(--display);
    font-size: 1.15rem;
    font-weight: 400;
  }

  h2 button {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    width: 100%;
    min-height: 2.5rem;
    padding: 0 0.9rem 0 0.6rem;
    border: 0;
    background: var(--ground);
    font-weight: 700;
    text-align: left;
    cursor: pointer;
  }

  h2 button:hover {
    background: var(--accent-soft);
  }

  .chevron {
    display: inline-flex;
    transition: rotate 150ms ease-out;
  }

  .chevron.open {
    rotate: 90deg;
  }

  .count {
    margin-left: auto;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    color: var(--ink-soft);
  }

  .fields {
    padding: 0.3rem 0 0.5rem;
  }

  code {
    font-size: 0.9em;
  }
</style>
