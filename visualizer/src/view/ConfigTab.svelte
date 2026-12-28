<!--
MOD LOG
- 2026-12-28 | c160190 | pre-release | savedCard, copy: show persisted browser edits with copy, reapply, and clear controls.
- 2026-12-28 | 6caa45f | pre-release | offer, reapply, cancelReapply, savedCard: preview diff and require two-step confirm before resend.
-->
<script lang="ts">
  import { ChevronRight, Copy, RotateCw, Send, Trash2, Undo2 } from "@lucide/svelte";
  import { socketUrl } from "../live/address";
  import { changedFields, javaLines } from "../live/changes";
  import { planReapply, savedChanges } from "../live/savedEdits";
  import { useApp } from "./app.svelte";
  import mark from "../brand/kodikas-mark-magenta.svg";
  import ConfigField from "./ConfigField.svelte";

  const app = useApp();
  const link = app.link;

  const changes = $derived(changedFields(link.groups, link.initial, link.values));
  const java = $derived(javaLines(changes));
  /** Which box was copied last, and whether the browser let us. */
  let copied = $state<{ box: "changes" | "saved"; ok: boolean } | null>(null);

  // Until the first connect, the saved edits are those of the address at the top.
  $effect(() => {
    const url = socketUrl(app.address);
    if (url) link.showSavedEdits(url);
  });

  const savedEdits = $derived(link.savedEdits);
  const savedJava = $derived(javaLines(savedChanges(savedEdits)));
  /** The box of live changes already offers an edit when it lists the same value. */
  const showSaved = $derived.by(() => {
    const listed = new Map(changes.map((change) => [change.field.id, change.value]));
    return savedEdits.some((edit) => listed.get(edit.id) !== edit.value);
  });
  const plan = $derived(planReapply(savedEdits, link.groups, link.values));

  /** What the user sees before sending. Confirming holds only for exactly this. */
  const offer = $derived(
    JSON.stringify([link.state, plan.send.map(({ edit, now, saved }) => [edit.id, now, saved])]),
  );
  let confirming = $state<string | null>(null);
  const confirmed = $derived(confirming === offer);
  // Forget it for good, so it does not come back when the old values do.
  $effect(() => {
    if (confirming !== offer) confirming = null;
  });
  let reapplyButton = $state<HTMLButtonElement>();

  function reapply(event: MouseEvent) {
    if (!confirmed) {
      confirming = offer;
      return;
    }
    // The second half of a double-click is not an answer.
    if (event.detail > 1) return;
    confirming = null;
    for (const { edit } of plan.send) link.patch(edit.id, edit.value);
  }

  function cancelReapply() {
    confirming = null;
    // The Cancel button goes away, so the focus needs a place.
    reapplyButton?.focus();
  }

  /** The clipboard API needs https; the robot's page is plain http, so fall back to selecting the text. */
  async function copy(event: MouseEvent & { currentTarget: HTMLElement }, box: "changes" | "saved", text: string) {
    const area = event.currentTarget.closest("section")?.querySelector("textarea");
    let ok = true;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      area?.focus();
      area?.select();
      ok = document.execCommand("copy");
    }
    copied = { box, ok };
    setTimeout(() => (copied = null), 2500);
  }

  function resetAll() {
    for (const change of changes) {
      if (change.initial !== null) link.patch(change.field.id, change.initial);
    }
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

{#snippet copyStatus(box: "changes" | "saved")}
  <span class="hint" role="status">
    {#if copied?.box === box}{copied.ok ? "Copied." : "Press Ctrl+C to copy the selected text."}{/if}
  </span>
{/snippet}

{#snippet savedCard()}
  {#if showSaved}
    <section class="changes saved" aria-label="Saved edits">
      <h2 class="plain">Saved edits ({savedEdits.length})</h2>
      <p class="hint">
        The robot confirmed these edits, but it loses them when it restarts. Copy them into your Java code to keep them.
        {#if !link.savedEditsStored}This browser could not store them, so they are gone when you close or reload this page.{/if}
        {#if savedEdits.some((edit) => edit.type === "enum")}Enum changes are comments: add the enum's class name.{/if}
      </p>
      <p class="hint">Edits are kept per address. Another robot with the same address shows them too, so check that this is the right robot.</p>
      <textarea readonly rows={Math.min(6, savedEdits.length)} value={savedJava} aria-label="Saved edits as Java"></textarea>
      <p class="hint">
        {#if link.state !== "live"}
          Connect to the robot to apply them again.
        {:else}
          {#if plan.already.length > 0}{plan.already.length} {plan.already.length === 1 ? "is" : "are"} already on the robot.{/if}
          {#if plan.missing.length > 0}{plan.missing.length} no longer {plan.missing.length === 1 ? "exists" : "exist"} there, or cannot hold the saved value.{/if}
        {/if}
      </p>
      {#if link.state === "live" && plan.send.length > 0}
        <p id="resend-title">Re-apply changes {plan.send.length} {plan.send.length === 1 ? "value" : "values"} on the robot:</p>
        <ul class="resend" aria-labelledby="resend-title">
          {#each plan.send as { edit, name, now, saved } (edit.id)}
            <li><strong>{name}</strong> <span>now {now}, saved {saved}</span></li>
          {/each}
        </ul>
      {/if}
      <div class="row">
        <button class="btn" onclick={(event) => copy(event, "saved", savedJava)}>
          <Copy size={15} aria-hidden="true" /> Copy as Java
        </button>
        <button
          class="btn"
          class:primary={confirmed}
          bind:this={reapplyButton}
          disabled={link.state !== "live" || plan.send.length === 0}
          onclick={reapply}
        >
          {#if confirmed}
            <Send size={15} aria-hidden="true" /> Send {plan.send.length} {plan.send.length === 1 ? "value" : "values"}
          {:else}
            <RotateCw size={15} aria-hidden="true" /> Re-apply to robot
          {/if}
        </button>
        {#if confirmed}
          <button class="btn" onclick={cancelReapply}>Cancel</button>
        {/if}
        <button class="btn" onclick={() => link.clearSavedEdits()}>
          <Trash2 size={15} aria-hidden="true" /> Clear
        </button>
        {@render copyStatus("saved")}
      </div>
    </section>
  {/if}
{/snippet}

{#if link.groups.length === 0}
  {@render savedCard()}
  <div class="empty">
    <img src={mark} alt="" width="29" height="43" />
    {#if link.state === "live"}
      <p>The robot has no <code>@Config</code> values.</p>
      <p class="hint">Add <code>@Config</code> to a class with <code>public static</code> fields that are not <code>final</code>, then deploy again.</p>
    {:else}
      <p>No config values yet.</p>
      <p class="hint">Connect to the robot with the address at the top. Its <code>@Config</code> values appear here.</p>
    {/if}
  </div>
{:else}
  <div class="search">
    <label>
      <span class="visually-hidden">Search config values</span>
      <input type="search" bind:value={search} placeholder="Search by class or field" autocomplete="off" />
    </label>
    {#if link.state !== "live"}
      <p class="hint" role="status">Disconnected. These are the last values received.</p>
    {/if}
  </div>

  {#if changes.length > 0}
    <section class="changes" aria-label="Changed values">
      <h2 class="plain">{changes.length} {changes.length === 1 ? "value" : "values"} changed</h2>
      <p class="hint">
        Edits made here are lost when the robot restarts. Copy them as Java to keep them.
        {#if changes.some((c) => c.initial === null)}A value that started as null cannot be reset here.{/if}
        {#if changes.some((c) => c.field.type === "enum")}Enum changes are comments: add the enum's class name.{/if}
      </p>
      <textarea readonly rows={Math.min(6, changes.length)} value={java} aria-label="Changed values as Java"></textarea>
      <div class="row">
        <button class="btn" onclick={(event) => copy(event, "changes", java)}>
          <Copy size={15} aria-hidden="true" /> Copy as Java
        </button>
        <button class="btn" disabled={link.state !== "live"} onclick={resetAll}>
          <Undo2 size={15} aria-hidden="true" /> Reset all
        </button>
        {@render copyStatus("changes")}
      </div>
    </section>
  {/if}

  {@render savedCard()}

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

  /* Not what the robot has now, so not in the live color. */
  .changes.saved {
    background: var(--ground);
  }

  .changes textarea {
    width: 100%;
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
