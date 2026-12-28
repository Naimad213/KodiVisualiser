<!--
MOD LOG
- 2026-12-28 | 95848eb | pre-release | robotPath, takeRobotPath: add robot path selector and Use robot path button.
- 2026-12-28 | 6caa45f | pre-release | robotPathTaken: show live confirmation and warning when start pose moved.
-->
<script lang="ts">
  import { ArrowDown, ArrowUp, Bot, CircleAlert, CircleCheck, Plus, Trash2 } from "@lucide/svelte";
  import { FIELD_SIZE } from "../lib/config/defaults";
  import { missing, type DriveModel, type PursuitParams } from "../pursuit/params";
  import { useApp, type RobotPathResult } from "./app.svelte";
  import NumberInput from "./NumberInput.svelte";

  const app = useApp();
  const { project } = app;

  const start = $derived(project.doc.start);
  const waypoints = $derived(project.doc.waypoints);
  const selected = $derived(app.selected === null ? null : waypoints[app.selected]);
  const pursuit = $derived(project.doc.pursuit);
  const drive = $derived(project.doc.drive);
  const onField = { min: 0, max: FIELD_SIZE };

  let chosenPath = $state("");
  /** The robot's path to use: the chosen one while the robot still sends it. */
  const robotPath = $derived(
    app.link.paths.find((path) => path.id === chosenPath) ?? app.link.paths.at(0),
  );
  /** What the last use did, and the plan it left. */
  let robotPathUsed = $state.raw<{ result: RobotPathResult; doc: typeof project.doc } | null>(null);
  const robotPathProblem = $derived(robotPathUsed?.result.ok === false ? robotPathUsed.result.text : null);
  /** Only while the plan is still what the robot's path made it: any edit or undo ends it. */
  const robotPathTaken = $derived(
    robotPathUsed?.result.ok && robotPathUsed.doc === project.doc ? robotPathUsed.result : null,
  );

  function takeRobotPath() {
    if (robotPath) robotPathUsed = { result: app.useRobotPath(robotPath), doc: project.doc };
  }

  /** How the simulated run ended, in words. */
  const result = $derived.by(() => {
    const { status, samples } = app.run;
    const seconds = app.playback.duration.toFixed(1);
    const chasing = (samples.at(-1)?.index ?? 0) + 1;
    if (status === "NOT_TUNED") {
      return { ok: false, text: `Not tuned. Set ${missing(pursuit)} above 0.` };
    }
    if (status === "TIMED_OUT") {
      return { ok: false, text: `Times out on waypoint ${chasing} after ${seconds} s.` };
    }
    if (status === "RUNNING") {
      return { ok: false, text: `Still chasing waypoint ${chasing} after ${seconds} s.` };
    }
    if (waypoints.length === 0) return { ok: false, text: "Add a waypoint to simulate a run." };
    return { ok: true, text: `Finishes in ${seconds} s.` };
  });

  const tuning: [string, [keyof PursuitParams, string][]][] = [
    ["Lookahead", [["targetR", "targetR (mm)"], ["targetT", "targetT"]]],
    ["Strafe", [["hV", "hV (power)"], ["hA", "hA (per s)"], ["hBr", "hBr (mm)"]]],
    ["Forward", [["vV", "vV (power)"], ["vA", "vA (per s)"], ["vBr", "vBr (mm)"]]],
    ["Turn", [["rV", "rV (power)"], ["rA", "rA (per s)"], ["rBr", "rBr (°)"]]],
    ["Done when", [["toleranceXY", "toleranceXY (mm)"], ["toleranceR", "toleranceR (°)"], ["timeoutSec", "timeoutSec"]]],
    ["Predicted stop", [["glideDecelFwd", "Forward decel"], ["glideDecelStrafe", "Strafe decel"]]],
    ["Velocity filter", [["kalmanQ", "kalmanQ"], ["kalmanR", "kalmanR"]]],
  ];

  const machine: [keyof DriveModel, string, number][] = [
    ["speed", "Full speed (mm/s)", 1],
    ["turnSpeed", "Full turn (°/s)", 1],
    ["length", "Length (mm)", 100],
    ["width", "Width (mm)", 100],
  ];
</script>

<section>
  <p class="result" class:bad={!result.ok} role="status">
    {#if result.ok}
      <CircleCheck size={17} aria-hidden="true" />
    {:else}
      <CircleAlert size={17} aria-hidden="true" />
    {/if}
    {result.text}
  </p>
</section>

<section>
  <h2>Start on the field</h2>
  <div class="grid three">
    <NumberInput label="X (mm)" value={start.x} {...onField} onchange={(x) => app.setStart({ x: x ?? 0 })} />
    <NumberInput label="Y (mm)" value={start.y} {...onField} onchange={(y) => app.setStart({ y: y ?? 0 })} />
    <NumberInput label="Facing (°)" value={start.heading} onchange={(heading) => app.setStart({ heading: heading ?? 0 })} />
  </div>
</section>

<section>
  <header>
    <h2>Waypoints</h2>
    <button class="btn" onclick={() => app.addWaypoint()}>
      <Plus size={15} aria-hidden="true" /> Add waypoint
    </button>
  </header>
  {#if robotPath}
    <div class="robot">
      {#if app.link.paths.length > 1}
        <label>
          <span>Robot path</span>
          <select
            value={robotPath.id}
            onchange={(e) => {
              chosenPath = e.currentTarget.value;
              robotPathUsed = null;
            }}
          >
            {#each app.link.paths as path (path.id)}
              <option value={path.id}>{path.id}</option>
            {/each}
          </select>
        </label>
      {/if}
      <button class="btn" onclick={takeRobotPath} title="Replaces the waypoints. Undo brings them back.">
        <Bot size={15} aria-hidden="true" /> Use robot path
      </button>
    </div>
    {#if robotPathProblem}
      <p class="problem" role="alert">
        <CircleAlert size={15} aria-hidden="true" /> {robotPathProblem}
      </p>
    {/if}
  {/if}
  <!-- Always here, so a screen reader hears it fill. Outside the block above, as a robot restart empties that. -->
  <p class="taken" class:visually-hidden={!robotPathTaken} role="status">
    {#if robotPathTaken}
      {#if robotPathTaken.startMoved}
        <CircleAlert size={15} aria-hidden="true" />
      {:else}
        <CircleCheck size={15} aria-hidden="true" />
      {/if}
      <span>{robotPathTaken.text}</span>
    {/if}
  </p>
  {#if waypoints.length > 0}
    <ol class="list">
      {#each waypoints as waypoint, index (index)}
        <li class="row" class:selected={app.selected === index}>
          <button class="choose" aria-pressed={app.selected === index} onclick={() => app.select(index)}>
            <span class="number">{index + 1}</span>
            <span class="call">{waypoint.x}, {waypoint.y}</span>
            <span class="heading">{waypoint.heading === null ? "keep" : `${waypoint.heading}°`}</span>
          </button>
          <button class="btn icon quiet" aria-label="Move waypoint {index + 1} up" disabled={index === 0} onclick={() => app.reorder(index, -1)}>
            <ArrowUp size={15} aria-hidden="true" />
          </button>
          <button class="btn icon quiet" aria-label="Move waypoint {index + 1} down" disabled={index === waypoints.length - 1} onclick={() => app.reorder(index, 1)}>
            <ArrowDown size={15} aria-hidden="true" />
          </button>
          <button class="btn icon quiet" aria-label="Delete waypoint {index + 1}" onclick={() => app.removeWaypoint(index)}>
            <Trash2 size={15} aria-hidden="true" />
          </button>
        </li>
      {/each}
    </ol>
  {:else}
    <p class="hint">No waypoints yet. Add one, or double-click the field.</p>
  {/if}
</section>

{#if selected && app.selected !== null}
  {@const index = app.selected}
  <section>
    <h2>Waypoint {index + 1}</h2>
    <div class="grid three">
      <NumberInput label="Right (mm)" value={selected.x} onchange={(x) => project.apply(app.editWaypoint(index, { x: x ?? 0 }))} />
      <NumberInput label="Forward (mm)" value={selected.y} onchange={(y) => project.apply(app.editWaypoint(index, { y: y ?? 0 }))} />
      <NumberInput label="Heading (°)" value={selected.heading} optional placeholder="keep" onchange={(heading) => project.apply(app.editWaypoint(index, { heading }))} />
    </div>
    <p class="hint">
      Measured from the start, as you pass them to <code>goTo</code>. A heading, or being
      last, makes the robot settle within the tolerances before it goes on.
    </p>
  </section>
{/if}

<section>
  <details>
    <summary><h2>Pursuit values</h2></summary>
    <p class="hint">The names in your KodiConfig. Saved with the file.</p>
    {#each tuning as [title, fields] (title)}
      <h3>{title}</h3>
      <div class="grid" class:three={fields.length === 3} class:two={fields.length === 2}>
        {#each fields as [name, label] (name)}
          <NumberInput {label} value={pursuit[name]} min={0} onchange={(value) => app.setPursuit(name, value ?? 0)} />
        {/each}
      </div>
    {/each}
  </details>
</section>

<section>
  <details>
    <summary><h2>Simulated robot</h2></summary>
    <p class="hint">What full power does. It has no inertia, so a real robot lags a little.</p>
    <div class="grid two">
      {#each machine as [name, label, min] (name)}
        <NumberInput {label} value={drive[name]} {min} onchange={(value) => app.setDrive(name, value ?? min)} />
      {/each}
    </div>
  </details>
</section>

<style>
  section {
    display: grid;
    /* Without this a long row widens the whole panel. */
    grid-template-columns: minmax(0, 1fr);
    gap: 0.55rem;
    padding: 0.9rem;
    border-bottom: 1px solid var(--line);
  }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .result {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    font-weight: 650;
    font-variant-numeric: tabular-nums;
  }

  .result.bad {
    color: var(--bad);
  }

  .robot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 0.45rem;
  }

  /* A row of its own: beside the button the names have no room. */
  .robot label {
    flex: 1 0 100%;
    display: flex;
    align-items: center;
    gap: 0.45rem;
    min-width: 0;
    white-space: nowrap;
  }

  .robot select {
    flex: 1;
  }

  .robot .btn {
    flex: none;
  }

  .problem {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    color: var(--bad);
    font-weight: 650;
  }

  .taken {
    display: flex;
    align-items: flex-start;
    gap: 0.4rem;
    font-weight: 650;
    overflow-wrap: anywhere;
  }

  .taken > :global(svg) {
    margin-top: 0.2rem;
  }

  .problem > :global(svg),
  .taken > :global(svg) {
    flex: none;
  }

  .grid {
    display: grid;
    gap: 0.45rem;
    align-items: end;
  }

  .three {
    grid-template-columns: 1fr 1fr 1fr;
  }

  .two {
    grid-template-columns: 1fr 1fr;
  }

  details > :global(* + *) {
    margin-top: 0.5rem;
  }

  .row {
    display: flex;
    align-items: center;
    border-radius: var(--radius);
  }

  .row .btn.icon {
    flex: none;
    width: 1.75rem;
  }

  .grid > :global(*) {
    min-width: 0;
  }

  .row.selected {
    background: var(--accent-soft);
  }

  .choose {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 0.6rem;
    min-width: 0;
    min-height: 2.3rem;
    overflow: hidden;
    padding: 0 0.4rem;
    border: 0;
    background: transparent;
    text-align: left;
    cursor: pointer;
  }

  .choose:hover {
    color: var(--accent-hover);
  }

  .number {
    min-width: 1.3rem;
    font-family: var(--display);
    font-size: 1.35rem;
    text-align: right;
  }

  .call {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .row.selected .call {
    font-weight: 700;
  }

  .heading {
    font-size: 0.87rem;
    font-variant-numeric: tabular-nums;
    color: var(--ink-soft);
    white-space: nowrap;
  }

  summary {
    cursor: pointer;
  }

  summary h2 {
    display: inline;
  }

  summary::marker {
    color: var(--accent);
  }
</style>
