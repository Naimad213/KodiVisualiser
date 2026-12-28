<!--
MOD LOG
- 2026-12-28 | 2979949 | pre-release | OpModeBar: add browser gamepad toggle, slot picker, controller selector, and status bar.
- 2026-12-28 | uncommitted (verify-fix) | pre-release | style: drop redundant pressed hover rule already covered in app.css.
-->
<script lang="ts">
  import { CirclePlay, CircleStop, Cpu, Gamepad2, Play } from "@lucide/svelte";
  import { untrack } from "svelte";
  import type { GamepadId, OpModeEntry } from "../protocol/messages";
  import { useApp } from "./app.svelte";

  const { link, gamepad } = useApp();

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

  const canDrive = $derived(link.state === "live" && link.hasOpModes && link.hasGamepad);
  const driving = $derived(gamepad.state !== "off");
  /** The robot's gamepad to drive the next time it is turned on. */
  let wanted = $state<GamepadId>(1);
  $effect(() => {
    // Looking for controllers changes what this effect would otherwise depend on.
    if (canDrive) return untrack(() => gamepad.watch());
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

    {#if canDrive}
      <div class="pad" role="group" aria-label="Browser gamepad">
        <button
          class="btn"
          aria-pressed={driving}
          onclick={() => (driving ? gamepad.turnOff() : gamepad.turnOn(wanted))}
        >
          <Gamepad2 size={16} aria-hidden="true" /> Use controller
        </button>
        <!-- Both choices wait until it is off, so no key press can move them while driving. -->
        <label>
          <span class="visually-hidden">Drive as</span>
          <select bind:value={wanted} disabled={driving}>
            <option value={1}>Gamepad 1</option>
            <option value={2}>Gamepad 2</option>
          </select>
        </label>
        {#if gamepad.pads.length > 1}
          <label class="named">
            <span class="visually-hidden">Controller</span>
            <select
              class="which"
              value={gamepad.chosen?.index}
              disabled={driving}
              onchange={(e) => gamepad.choose(Number(e.currentTarget.value))}
            >
              {#each gamepad.pads as p (p.index)}
                <option value={p.index}>{p.index + 1}: {p.name}</option>
              {/each}
            </select>
          </label>
        {:else if gamepad.chosen}
          <span class="named which" title={gamepad.chosen.name}>{gamepad.chosen.name}</span>
        {/if}
        <span class="only">Pit and bench only</span>
        <p class="says" class:moving={gamepad.state === "on"} role="status">{gamepad.message}</p>
      </div>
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

  .pad {
    display: flex;
    flex: 1 1 44rem;
    align-items: center;
    gap: 0.35rem 0.5rem;
    min-width: 0;
  }

  .named {
    min-width: 5rem;
  }

  .which {
    display: block;
    width: 100%;
    max-width: 13rem;
    overflow: hidden;
    font-weight: 650;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .only {
    padding: 0.1rem 0.5rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    font-size: 0.8rem;
    font-weight: 700;
    white-space: nowrap;
  }

  /* Wide enough for two lines at 1024 px, so the bar keeps its height as the words change. */
  .says {
    flex: 1 0 13rem;
    font-size: 0.87rem;
    line-height: 1.2;
  }

  @media (max-width: 760px) {
    .pad {
      flex-wrap: wrap;
    }
  }

  .says.moving {
    color: var(--live-ink);
    font-weight: 700;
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
