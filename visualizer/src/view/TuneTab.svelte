<!--
MOD LOG
- 2027-01-01 | pre-release | pre-release | sendToRobot, sent: say what the robot answered, not only that the values went out.
- 2027-01-01 | pre-release | pre-release | .result: long text wraps beside an icon that keeps its size.
-->
<script lang="ts">
  import { CircleAlert, CircleCheck, Circle, Download, Square, Trash2, Upload } from "@lucide/svelte";
  import { filterFacts } from "../pursuit/kalman";
  import { missing } from "../pursuit/params";
  import { KIND_NAMES, adviseGlide, advise, coastDistance, type Kind } from "../tuning/advice";
  import { peakOf } from "../tuning/recording";
  import { previewFilter, simulatedCurves } from "../tuning/series";
  import { TEST_PATHS } from "../tuning/testpaths";
  import { useApp } from "./app.svelte";
  import LineChart, { type Line } from "./LineChart.svelte";
  import NumberInput from "./NumberInput.svelte";

  const app = useApp();
  const { project, recorder, link } = app;

  const pursuit = $derived(project.doc.pursuit);
  const kinds = Object.keys(KIND_NAMES) as Kind[];
  const live = $derived(link.state === "live");

  // How the runs measured up.
  const sim = $derived(app.simJudged);
  const rob = $derived(app.recJudged);
  const simAdvice = $derived(
    sim && app.run.status !== "NOT_TUNED" ? advise(app.judgedAs, app.run.status, sim.metrics, pursuit) : [],
  );
  const robAdvice = $derived.by(() => {
    if (!rob) return [];
    // A recording carries no follower status, so a run that ended short is called out here instead.
    const short =
      rob.finalError > pursuit.toleranceXY
        ? [`Ended ${rob.finalError.toFixed(0)} mm from the last waypoint. If the follower timed out, check the motor directions and pose axes, or raise the tolerance or the max speed.`]
        : [];
    return [...short, ...advise(app.judgedAs, "FINISHED", rob.metrics, pursuit)];
  });

  const fixed = (v: number | undefined, digits: number) =>
    v === undefined || !Number.isFinite(v) ? "-" : v.toFixed(digits);
  const rows = $derived([
    ["Overshoot (mm)", sim?.metrics.overshoot, rob?.metrics.overshoot, 0],
    // Along a path with corners, distance from the start-to-end line says nothing.
    [
      "Sideways drift (mm)",
      app.judgedAs === "PATH" ? undefined : sim?.metrics.crossTrack,
      app.judgedAs === "PATH" ? undefined : rob?.metrics.crossTrack,
      0,
    ],
    ["Turn overshoot (°)", sim?.metrics.headingOvershoot, rob?.metrics.headingOvershoot, 1],
    ["Time (s)", sim?.metrics.duration, rob?.metrics.duration, 1],
    ["Stops short by (mm)", sim?.finalError, rob?.finalError, 0],
    ["Top speed (mm/s)", sim?.peakSpeed, rob?.peakSpeed, 0],
  ] as [string, number | undefined, number | undefined, number][]);

  // The velocity filter.
  let noise = $state(60);
  let source = $state<"sim" | "robot">("sim");
  const facts = $derived(filterFacts(pursuit.kalmanQ, pursuit.kalmanR));

  const robotSpeeds = $derived.by(() => {
    void recorder.version;
    const run = recorder.run;
    const keep = run.raw.map((v, i) => (Number.isFinite(v) ? i : -1)).filter((i) => i >= 0);
    return {
      t: keep.map((i) => run.t[i]),
      raw: keep.map((i) => run.raw[i]),
      reported: keep.map((i) => run.filtered[i]),
    };
  });
  const hasRobotSpeeds = $derived(robotSpeeds.raw.length >= 3);
  const shown = $derived(source === "robot" && hasRobotSpeeds ? "robot" : "sim");

  const chart = $derived.by(() => {
    if (shown === "robot") {
      const { t, raw, reported } = robotSpeeds;
      const preview = previewFilter(t, raw, pursuit.kalmanQ, pursuit.kalmanR);
      const lines: Line[] = [{ name: "Robot's raw speed", values: raw, look: "faint" }];
      if (reported.some((v) => Number.isFinite(v))) {
        lines.push({ name: "Robot's filtered speed", values: reported, look: "dotted" });
      }
      lines.push({ name: "With these Q and R", values: preview, look: "main" });
      return { t, lines, peak: peakOf(raw), settled: peakOf(preview) };
    }
    const c = simulatedCurves(app.run.samples, pursuit.kalmanQ, pursuit.kalmanR, noise);
    return {
      t: c.t,
      lines: [
        { name: "Sensor", values: c.raw, look: "faint" },
        { name: "Real speed", values: c.truth!, look: "dotted" },
        { name: "Filtered", values: c.filtered, look: "main" },
      ] satisfies Line[],
      peak: peakOf(c.raw),
      settled: peakOf(c.filtered),
    };
  });
  const chartSummary = $derived(
    `Speed over time. Highest raw reading ${fixed(chart.peak, 0)} millimeters per second, highest filtered ${fixed(chart.settled, 0)}. ${
      facts.on ? `Filter settles in about ${facts.settleMs} milliseconds.` : "The filter is off."
    }`,
  );

  // Glide calibration.
  let coastSpeed = $state(800);
  let measured = $state<number | null>(null);
  let axis = $state<"glideDecelFwd" | "glideDecelStrafe">("glideDecelFwd");
  const decel = $derived(pursuit[axis]);
  const predicted = $derived(coastDistance(coastSpeed, decel));
  const glideAdvice = $derived(
    measured === null ? [] : adviseGlide(axis, coastSpeed, measured, predicted, decel),
  );

  const simStatus = $derived.by(() => {
    if (app.run.status === "NOT_TUNED") return { ok: false, text: `Not tuned. Set ${missing(pursuit)} above 0.` };
    if (!sim) return { ok: false, text: "Add a waypoint, or pick a test path." };
    if (app.run.status === "TIMED_OUT") return { ok: false, text: "Times out before it arrives." };
    return { ok: true, text: `Judged as: ${KIND_NAMES[app.judgedAs].toLowerCase()}.` };
  });

  type PursuitName = (typeof app.differing)[number];
  /** The values sent last, until the plan changes. */
  let sentNames = $state.raw<PursuitName[]>([]);
  $effect(() => {
    void pursuit;
    sentNames = [];
  });

  function sendToRobot() {
    const names = app.differing;
    app.pushToRobot();
    sentNames = names;
  }

  /** What became of them; null once the robot's answers are no longer known. */
  const sent = $derived.by(() => {
    const answers = sentNames.map((name) => {
      const held = app.robotPursuit?.[name];
      return { name, status: held && link.statuses.get(held.id) };
    });
    if (answers.length === 0 || answers.some(({ status }) => !status)) return null;
    const count = `${answers.length} ${answers.length === 1 ? "value" : "values"}`;
    const refused = answers.flatMap(({ name, status }) =>
      status?.kind === "error" ? [{ name, why: status.message }] : [],
    );
    if (refused.length > 0) {
      const why = [...new Set(refused.map((r) => r.why))].join(" ");
      return { ok: false, text: `Not saved on the robot: ${refused.map((r) => r.name).join(", ")}. ${why}` };
    }
    const waiting = answers.some(({ status }) => status?.kind === "pending");
    return { ok: true, text: waiting ? `Sending ${count}...` : `Sent ${count}.` };
  });
</script>

<section>
  <h2>Test paths</h2>
  <p class="hint">
    The same paths the on-robot tuner drives. Picking one replaces your waypoints; Undo brings them back.
  </p>
  <div class="tests">
    {#each TEST_PATHS as test (test.kind)}
      <button class="btn" onclick={() => app.loadTest(test)} title={test.detail}>
        {test.name}
      </button>
    {/each}
  </div>
  <label class="pick">
    <span>Judge the run as</span>
    <select bind:value={app.kind}>
      <option value="AUTO">Automatic ({KIND_NAMES[app.judgedAs].toLowerCase()})</option>
      {#each kinds as kind (kind)}
        <option value={kind}>{KIND_NAMES[kind]}</option>
      {/each}
    </select>
  </label>
</section>

<section>
  <h2>How the run went</h2>
  <p class="result" class:bad={!simStatus.ok} role="status">
    {#if simStatus.ok}<CircleCheck size={17} aria-hidden="true" />{:else}<CircleAlert size={17} aria-hidden="true" />{/if}
    {simStatus.text}
  </p>

  {#if sim}
    <table>
      <caption class="visually-hidden">Measurements of the simulated and the recorded run</caption>
      <thead>
        <tr><th scope="col">Measured</th><th scope="col">Simulated</th><th scope="col">Robot</th></tr>
      </thead>
      <tbody>
        {#each rows as [name, simulated, recorded, digits] (name)}
          <tr>
            <th scope="row">{name}</th>
            <td>{fixed(simulated, digits)}</td>
            <td>{fixed(recorded, digits)}</td>
          </tr>
        {/each}
      </tbody>
    </table>

    {#if simAdvice.length}
      <h3>Simulation says</h3>
      <ul class="advice">
        {#each simAdvice as line (line)}<li>{line}</li>{/each}
      </ul>
    {/if}
    {#if robAdvice.length}
      <h3>Robot run says</h3>
      <p class="hint">Judged as if the run finished, since a recording has no follower status.</p>
      <ul class="advice">
        {#each robAdvice as line (line)}<li>{line}</li>{/each}
      </ul>
    {/if}
  {/if}
</section>

<section>
  <h2>Record the robot</h2>
  <p class="hint">
    Press Record, run the test on the robot, then Stop. The recording is judged from the pose it started at,
    like the on-robot tuner. Telemetry has to be arriving.
  </p>
  <div class="row">
    {#if recorder.recording}
      <button class="btn primary" onclick={() => recorder.stop()}>
        <Square size={15} aria-hidden="true" /> Stop
      </button>
    {:else}
      <button class="btn primary" disabled={!live} onclick={() => recorder.start()}>
        <Circle size={15} aria-hidden="true" /> Record
      </button>
    {/if}
    <button class="btn" disabled={recorder.count === 0 && !recorder.recording} onclick={() => recorder.clear()}>
      <Trash2 size={15} aria-hidden="true" /> Clear
    </button>
    <span class="count" role="status">
      {#if recorder.recording}Recording, {recorder.count} samples{:else if recorder.ended}{recorder.ended}{:else if recorder.full}Full at {recorder.limit} samples{:else if recorder.count}{recorder.count} samples{:else if !live}Connect to the robot first{/if}
    </span>
  </div>
</section>

<section>
  <h2>Velocity filter</h2>
  <p class="hint">
    The robot filters its measured velocity with these two values before it predicts where it will stop.
    Both have to be above 0, or the raw velocity is used.
  </p>
  <div class="grid two">
    <NumberInput label="kalmanQ" value={pursuit.kalmanQ} min={0} onchange={(v) => app.setPursuit("kalmanQ", v ?? 0)} />
    <NumberInput label="kalmanR" value={pursuit.kalmanR} min={0} onchange={(v) => app.setPursuit("kalmanR", v ?? 0)} />
  </div>

  <dl class="numbers">
    <div><dt>Filter</dt><dd>{facts.on ? "On" : "Off"}</dd></div>
    {#if facts.on}
      <div><dt>A sudden change shows within</dt><dd>about {facts.settleMs} ms</dd></div>
      <div><dt>Noise left in the output</dt><dd>{(facts.noiseLeft * 100).toFixed(0)} %</dd></div>
    {/if}
  </dl>
  <p class="hint">
    Raise Q if the filtered speed lags. Raise R if it is still jumpy.
    {#if facts.on}Figures assume the robot's 100 Hz loop.{/if}
  </p>

  <div class="tabs2" role="group" aria-label="Where the speeds come from">
    <button class="btn" aria-pressed={shown === "sim"} onclick={() => (source = "sim")}>Simulation</button>
    <button class="btn" aria-pressed={shown === "robot"} disabled={!hasRobotSpeeds} onclick={() => (source = "robot")}>
      Robot recording
    </button>
  </div>
  {#if shown === "sim"}
    <NumberInput label="Sensor noise (mm/s)" value={noise} min={0} onchange={(v) => (noise = v ?? 0)} />
  {:else}
    <p class="hint">
      The recording's own speeds, run through the filter with the values above. The robot filters each direction
      and this filters the speed, so it is close rather than exact.
    </p>
  {/if}
  {#if chart.t.length > 1}
    <LineChart t={chart.t} lines={chart.lines} summary={chartSummary} />
  {:else}
    <p class="hint">Nothing to draw yet. Add a waypoint to simulate a run.</p>
  {/if}
  {#if !hasRobotSpeeds}
    <p class="hint">
      To use a recording, have the robot send <code>rawSpeed</code> (and <code>filteredSpeed</code>) in mm/s with
      <code>KodiVisualizer.put</code>. The tuner's "Raw speed" lines work too.
    </p>
  {/if}
</section>

<section>
  <h2>Glide</h2>
  <p class="hint">
    Cut the power at a known speed, measure how far the robot coasts, and see what the deceleration should be.
  </p>
  <label class="pick">
    <span>Direction</span>
    <select bind:value={axis}>
      <option value="glideDecelFwd">Forward (glideDecelFwd)</option>
      <option value="glideDecelStrafe">Sideways (glideDecelStrafe)</option>
    </select>
  </label>
  <div class="grid two">
    <NumberInput label="Speed at the cut (mm/s)" value={coastSpeed} min={0} onchange={(v) => (coastSpeed = v ?? 0)} />
    <NumberInput label="Measured coast (mm)" value={measured} min={0} optional placeholder="none yet" onchange={(v) => (measured = v)} />
  </div>
  <dl class="numbers">
    <div><dt>Deceleration now</dt><dd>{decel.toFixed(0)} mm/s²</dd></div>
    <div><dt>It predicts a coast of</dt><dd>{predicted.toFixed(0)} mm</dd></div>
  </dl>
  {#if glideAdvice.length}
    <ul class="advice">
      {#each glideAdvice as line (line)}<li>{line}</li>{/each}
    </ul>
  {/if}
</section>

<section>
  <h2>Plan and robot values</h2>
  {#if !app.robotPursuit}
    <p class="hint">Connect to a robot that has the KodiConfig values to copy them either way.</p>
  {:else if app.differing.length === 0}
    <p class="result"><CircleCheck size={17} aria-hidden="true" /> The plan and the robot hold the same values.</p>
  {:else}
    <p class="hint" role="status">They differ in {app.differing.join(", ")}.</p>
    <div class="row">
      <button class="btn" onclick={() => app.pullFromRobot()}>
        <Download size={15} aria-hidden="true" /> Take the robot's
      </button>
      <button class="btn" disabled={!live} onclick={sendToRobot}>
        <Upload size={15} aria-hidden="true" /> Send the plan's
      </button>
    </div>
    {#if sent?.ok}
      <p class="hint" role="status">{sent.text}</p>
    {:else if sent}
      <p class="result bad" role="alert"><CircleAlert size={17} aria-hidden="true" /> {sent.text}</p>
    {/if}
  {/if}
</section>

<style>
  section {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.55rem;
    padding: 0.9rem;
    border-bottom: 1px solid var(--line);
  }

  .tests {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.4rem;
  }

  .tests .btn {
    min-width: 0;
    padding: 0.35rem 0.4rem;
    font-size: 0.82rem;
    white-space: nowrap;
  }

  .row,
  .tabs2 {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
  }

  .count {
    font-size: 0.87rem;
    color: var(--ink-soft);
    font-variant-numeric: tabular-nums;
  }

  .pick {
    display: grid;
    gap: 0.2rem;
    font-size: 0.87rem;
    font-weight: 650;
  }

  .result {
    display: flex;
    align-items: flex-start;
    gap: 0.4rem;
    font-weight: 650;
    overflow-wrap: anywhere;
  }

  /* Level with the first line when the text wraps. */
  .result :global(svg) {
    flex: none;
    margin-top: 0.12rem;
  }

  .result.bad {
    color: var(--bad);
  }

  .grid {
    display: grid;
    gap: 0.45rem;
    align-items: end;
  }

  .two {
    grid-template-columns: 1fr 1fr;
  }

  .grid > :global(*) {
    min-width: 0;
  }

  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.85rem;
    font-variant-numeric: tabular-nums;
  }

  th,
  td {
    padding: 0.3rem 0.35rem;
    border-bottom: 1px solid var(--line);
    text-align: right;
    white-space: nowrap;
  }

  thead th {
    font-family: var(--display);
    font-weight: 400;
    color: var(--accent);
  }

  th[scope="row"] {
    font-weight: 500;
    text-align: left;
    white-space: normal;
    color: var(--ink-soft);
  }

  thead th:first-child {
    text-align: left;
  }

  .advice {
    display: grid;
    gap: 0.35rem;
    padding-left: 1rem;
    list-style: disc;
    font-size: 0.9rem;
  }

  .numbers {
    display: grid;
    gap: 0.25rem;
    font-size: 0.9rem;
  }

  .numbers div {
    display: flex;
    justify-content: space-between;
    gap: 0.6rem;
    padding: 0.25rem 0;
    border-bottom: 1px solid var(--line);
  }

  .numbers dt {
    color: var(--ink-soft);
  }

  .numbers dd {
    font-weight: 650;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
</style>
