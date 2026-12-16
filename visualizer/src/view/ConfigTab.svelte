<script lang="ts">
  import { ChevronRight, Copy, Undo2 } from "@lucide/svelte";
  import { changedFields, javaLines } from "../live/changes";
  import { useApp } from "./app.svelte";
  import mark from "../brand/kodikas-mark-magenta.svg";
  import ConfigField from "./ConfigField.svelte";

  const app = useApp();
  const link = app.link;

  const changes = $derived(changedFields(link.groups, link.initial, link.values));
  const java = $derived(javaLines(changes));
  let copied = $state<"yes" | "no" | null>(null);
  let box = $state<HTMLTextAreaElement | undefined>();

  /** The clipboard API needs https; the robot's page is plain http, so fall back to selecting the text. */
  async function copy() {
    try {
      await navigator.clipboard.writeText(java);
      copied = "yes";
    } catch {
      box?.focus();
      box?.select();
      copied = document.execCommand("copy") ? "yes" : "no";
    }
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

{#if link.groups.length === 0}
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
      <textarea bind:this={box} readonly rows={Math.min(6, changes.length)} value={java} aria-label="Changed values as Java"></textarea>
      <div class="row">
        <button class="btn" onclick={copy}><Copy size={15} aria-hidden="true" /> Copy as Java</button>
        <button class="btn" disabled={link.state !== "live"} onclick={resetAll}>
          <Undo2 size={15} aria-hidden="true" /> Reset all
        </button>
        <span class="hint" role="status">
          {#if copied === "yes"}Copied.{:else if copied === "no"}Press Ctrl+C to copy the selected text.{/if}
        </span>
      </div>
    </section>
  {/if}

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
