<!--
MOD LOG
- 2026-12-28 | 2979949 | pre-release | OpModeBar: add browser gamepad toggle, slot picker, controller selector, and status bar.
- 2026-12-28 | uncommitted (verify-fix) | pre-release | style: drop redundant pressed hover rule already covered in app.css.
- 2027-01-01 | pre-release | pre-release | bar, picked, flavors: always there while connected and says what is missing; Utility group; the picked OpMode survives a reconnect.
- 2027-01-01 | pre-release | pre-release | .ops, .pad, .says, .missing, .no-pad: long messages wrap and grow downwards, and the buttons stay where they are.
- 2027-01-01 | pre-release | pre-release | command, Stop: Stop is never disabled; Init and Start from the keyboard leave the focus on the status; an end from elsewhere is a plain note after the controller.
- 2027-01-01 | pre-release | pre-release | label (L53): treat OpModeMeta.DefaultGroup ("$$$$$$$") as ungrouped.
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
    ["UTILITY", "Utility"],
  ] as const;

  /** The picked OpMode's name; follows the robot while one is initialised or running. */
  let picked = $state("");
  $effect(() => {
    if (link.opMode.name) picked = link.opMode.name;
  });
  $effect(() => {
    // A name the robot no longer lists cannot be initialised. While it reconnects there is no list yet.
    if (link.hasOpModes && picked && !link.opModes.some((o) => o.name === picked)) picked = "";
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

  let statusText = $state<HTMLElement>();

  function command(event: MouseEvent & { currentTarget: HTMLButtonElement }, action: "init" | "start") {
    const sent = link.runOpMode(action, action === "init" ? picked : undefined);
    // The button is disabled from here on, so a keyboard user needs a place to go on from. Not Stop:
    // a second quick Enter would press it. After a mouse click Space stays the playback key.
    if (sent && event.detail === 0) statusText?.focus();
  }

  const DEFAULT_GROUP = "$$$$$$$";
  const label = (o: OpModeEntry) =>
    o.group && o.group !== DEFAULT_GROUP ? `${o.group} / ${o.name}` : o.name;
  const choices = $derived(
    flavors.map(([flavor, title]) => ({
      title,
      items: link.opModes.filter((o) => o.flavor === flavor),
    })),
  );
</script>

{#if link.state === "live"}
  <section class="ops" aria-label="OpMode control">
    <Cpu size={18} aria-hidden="true" />
    {#if link.hasOpModes}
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

      <p class="state" class:running={status === "RUNNING"} role="status" tabindex="-1" bind:this={statusText}>
        <span class="visually-hidden">Status: </span>{status}
      </p>

      <button
        class="btn"
        disabled={!stopped || picked === "" || link.opModeBusy}
        onclick={(event) => command(event, "init")}
      >
        <Play size={15} aria-hidden="true" /> Init
      </button>
      <button
        class="btn primary"
        disabled={status !== "INIT" || link.opModeBusy}
        onclick={(event) => command(event, "start")}
      >
        <CirclePlay size={15} aria-hidden="true" /> Start
      </button>
      <!-- Never disabled: the robot may still carry out an init this page stopped waiting for. -->
      <button class="btn" onclick={() => link.runOpMode("stop")}>
        <CircleStop size={15} aria-hidden="true" /> Stop
      </button>
    {:else}
      <p class="missing" role="status">
        {#if link.opModesLate}
          The robot did not send its OpModes. Config and telemetry still work. Check that the robot has the newest
          KodiVisualizer and was restarted after the install.
        {:else}
          Waiting for the robot's OpModes
        {/if}
      </p>
    {/if}

    {#if link.opModeProblem}
      <p class="problem" role="alert">{link.opModeProblem}</p>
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
    {:else if !link.hasGamepad}
      <p class="no-pad hint">
        <Gamepad2 size={16} aria-hidden="true" /> To use a controller here, the robot needs a newer KodiVisualizer.
      </p>
    {/if}

    <!-- Last, so they do not push the controller down. -->
    {#if link.opModeBusy}
      <p class="hint" role="status">Waiting for the robot...</p>
    {:else if link.opModeStoppedItself}
      <p class="hint" role="status">The OpMode ended by itself or was stopped somewhere else.</p>
    {/if}
  </section>
{/if}

<style>
  .ops {
    grid-area: ops;
    display: flex;
    flex-wrap: wrap;
    /* From the top, so a message that wraps does not move the buttons beside it. */
    align-items: flex-start;
    gap: 0.5rem;
    padding: 0.4rem 0.75rem;
    border-bottom: 1px solid var(--line);
    background: var(--panel);
  }

  .ops > :global(svg) {
    flex: none;
    height: var(--control);
  }

  /* Centred on the first row while it is one line. */
  .state,
  .missing,
  .problem,
  .hint,
  .which,
  .says {
    min-height: var(--control);
  }

  .state,
  .missing,
  .problem,
  .hint,
  .says {
    display: flex;
    align-items: center;
  }

  .missing {
    flex: 1;
    min-width: 0;
  }

  .no-pad {
    display: inline-flex;
    gap: 0.4rem;
  }

  .no-pad :global(svg) {
    flex: none;
  }

  /* A row of its own, or it would squeeze the text before it. */
  .missing ~ .no-pad {
    flex-basis: 100%;
  }

  .pick select {
    min-width: 14rem;
    max-width: 22rem;
  }

  .state {
    justify-content: center;
    min-width: 6.5rem;
    padding: 0 0.6rem;
    border-radius: var(--radius);
    background: var(--ground);
    border: 1px solid var(--line-strong);
    font-family: var(--display);
    font-size: 1.05rem;
  }

  .state.running {
    background: var(--live);
    border-color: var(--live-ink);
    color: var(--on-lime);
  }

  .pad {
    display: flex;
    flex: 1 1 44rem;
    flex-wrap: wrap;
    align-items: flex-start;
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
    line-height: var(--control);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* A lone controller's name takes only the room it needs. */
  span.which {
    width: auto;
  }

  .only {
    margin-block: calc((var(--control) - 1.45em - 0.2rem - 2px) / 2);
    padding: 0.1rem 0.5rem;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    font-size: 0.8rem;
    font-weight: 700;
    white-space: nowrap;
  }

  /* Its place depends on this width and not on the words, so a longer message only grows downwards. */
  .says {
    flex: 1 1 18rem;
    min-width: 0;
    font-size: 0.87rem;
    line-height: 1.3;
    text-wrap: pretty;
    overflow-wrap: anywhere;
  }

  .says.moving {
    color: var(--live-ink);
    font-weight: 700;
  }

  .problem {
    min-width: 0;
    padding: 0.2rem 0.5rem;
    border-radius: var(--radius);
    background: var(--bad-soft);
    color: var(--bad);
    font-weight: 650;
    font-size: 0.9rem;
  }
</style>
