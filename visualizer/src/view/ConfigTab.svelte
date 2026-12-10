<script lang="ts">
  import { ChevronRight } from "@lucide/svelte";
  import { useApp } from "./app.svelte";
  import mark from "../brand/kodikas-mark-magenta.svg";
  import ConfigField from "./ConfigField.svelte";

  const app = useApp();
  const link = app.link;

  let search = $state("");
  let closed = $state<Record<string, boolean>>({});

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

  {#each shown as group (group.id)}
    {@const open = search !== "" || !closed[group.id]}
    <section>
      <h2>
        <button aria-expanded={open} onclick={() => (closed[group.id] = open)} title={group.id}>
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
