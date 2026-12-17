<script lang="ts">
  import { CirclePlay, CircleStop, Cpu, Play } from "@lucide/svelte";
  import type { OpModeEntry } from "../protocol/messages";
  import { useApp } from "./app.svelte";

  const link = useApp().link;

  const flavors = [
    ["AUTONOMOUS", "Autonomous"],
    ["TELEOP", "TeleOp"],
  ] as const;

  /** The picked OpMode's name; follows the robot while one is initialised or running. */
  let picked = $state("");
  $effect(() => {
    if (link.opMode.name) picked = link.opMode.name;
  });
  $effect(() => {
    // A name the robot no longer lists cannot be initialised.
    if (picked && !link.opModes.some((o) => o.name === picked)) picked = "";
  });

  const status = $derived(link.opMode.status);
  const stopped = $derived(status === "STOPPED");
  const label = (o: OpModeEntry) => (o.group ? `${o.group} / ${o.name}` : o.name);
  const choices = $derived(
    flavors.map(([flavor, title]) => ({
      title,
      items: link.opModes.filter((o) => o.flavor === flavor),
    })),
  );
</script>

{#if link.state === "live" && link.hasOpModes}
  <section class="ops" aria-label="OpMode control">
    <Cpu size={18} aria-hidden="true" />
    <label class="pick">
      <span class="visually-hidden">OpMode</span>
      <select bind:value={picked} disabled={!stopped || link.opModeBusy}>
        <option value="" disabled>
          {link.opModes.length === 0 ? "No OpModes found" : "Choose an OpMode"}
        </option>
        {#each choices as { title, items } (title)}
          {#if items.length > 0}
            <optgroup label={title}>
              {#each items as o (o.name)}
                <option value={o.name}>{label(o)}</option>
              {/each}
            </optgroup>
          {/if}
        {/each}
      </select>
    </label>

    <p class="state" class:running={status === "RUNNING"} role="status">
      <span class="visually-hidden">Status: </span>{status}
    </p>

    <button
      class="btn"
      disabled={!stopped || picked === "" || link.opModeBusy}
      onclick={() => link.runOpMode("init", picked)}
    >
      <Play size={15} aria-hidden="true" /> Init
    </button>
    <button class="btn primary" disabled={status !== "INIT" || link.opModeBusy} onclick={() => link.runOpMode("start")}>
      <CirclePlay size={15} aria-hidden="true" /> Start
    </button>
    <button class="btn" disabled={stopped && !link.opModeBusy} onclick={() => link.runOpMode("stop")}>
      <CircleStop size={15} aria-hidden="true" /> Stop
    </button>

    {#if link.opModeProblem}
      <p class="problem" role="alert">{link.opModeProblem}</p>
    {:else if link.opModeBusy}
      <p class="hint" role="status">Waiting for the robot...</p>
    {/if}
  </section>
{/if}

<style>
  .ops {
    grid-area: ops;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    padding: 0.4rem 0.75rem;
    border-bottom: 1px solid var(--line);
    background: var(--panel);
  }

  .pick select {
    min-width: 14rem;
    max-width: 22rem;
  }

  .state {
    min-width: 6.5rem;
    padding: 0.15rem 0.6rem;
    border-radius: var(--radius);
    background: var(--ground);
    border: 1px solid var(--line-strong);
    font-family: var(--display);
    font-size: 1.05rem;
    text-align: center;
  }

  .state.running {
    background: var(--live);
    border-color: var(--live-ink);
    color: var(--on-lime);
  }

  .problem {
    padding: 0.2rem 0.5rem;
    border-radius: var(--radius);
    background: var(--bad-soft);
    color: var(--bad);
    font-weight: 650;
    font-size: 0.9rem;
  }
</style>
