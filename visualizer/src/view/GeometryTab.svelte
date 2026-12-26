<script lang="ts">
  import { CircleAlert } from "@lucide/svelte";
  import { closestOnLine, followPoint } from "../pursuit/math";
  import { useApp } from "./app.svelte";
  import NumberInput from "./NumberInput.svelte";

  const app = useApp();

  /** The leg in the picture, in millimeters. A is on the left, B on the right. */
  const LENGTH = 1600;
  const targetR = $derived(app.project.doc.pursuit.targetR);
  const targetT = $derived(app.project.doc.pursuit.targetT);

  /** How far along the leg the robot is, in percent, and how far off the line, in millimeters. */
  let along = $state(35);
  let off = $state(300);

  const robot = $derived({ x: (along / 100) * LENGTH, y: off });
  const nearest = $derived(closestOnLine(0, 0, LENGTH, 0, robot.x, robot.y));
  const aim = $derived.by(() => {
    const [x, y] = followPoint(0, 0, LENGTH, 0, robot.x, robot.y, targetR, targetT);
    return { x, y };
  });
  const lookahead = $derived(targetR + Math.max(0, targetT) * nearest.distance);
  const atTarget = $derived(aim.x === LENGTH);
  const toTarget = $derived(Math.hypot(LENGTH - robot.x, robot.y));
  const inside = $derived(toTarget < targetR);

  /** The picture has y pointing down. */
  const up = (y: number) => -y;
  const lowTargetT = $derived(targetT <= 1.5);
</script>

<section>
  <h2>How the robot picks where to steer</h2>
  <p class="hint">
    Every 10 ms the robot finds the closest point on the line from the last waypoint to the next one,
    and steers at a point further along it.
  </p>

  <svg viewBox="-130 -900 1860 1160" role="img" aria-labelledby="geo-title geo-desc">
    <title id="geo-title">Pursuit geometry</title>
    <desc id="geo-desc">
      The robot is {off.toFixed(0)} millimeters off the line and {along.toFixed(0)} percent of the way along it.
      It steers at a point {lookahead.toFixed(0)} millimeters past the closest point{atTarget ? ", which is the target itself" : ""}.
    </desc>

    <!-- The area inside targetR of the robot: here the robot aims at the target itself. -->
    <circle class="reach" cx={robot.x} cy={up(robot.y)} r={targetR} />

    <!-- The leg from the last waypoint A to the target B. -->
    <line class="leg" x1="0" y1="0" x2={LENGTH} y2="0" />

    <!-- How far off the line the robot is. -->
    <line class="off" x1={robot.x} y1={up(robot.y)} x2={nearest.x} y2={up(nearest.y)} />

    <!-- The lookahead, measured along the line from P. -->
    <line class="ahead" x1={nearest.x} y1="0" x2={aim.x} y2="0" />

    <!-- Where the robot steers. -->
    <line class="steer" x1={robot.x} y1={up(robot.y)} x2={aim.x} y2={up(aim.y)} />

    <g class="mark">
      <circle class="a" cx="0" cy="0" r="50" />
      <text x="0" y="150">A</text>
      <circle class="b" cx={LENGTH} cy="0" r="62" />
      <text x={LENGTH} y="150">B</text>

      <circle class="p" cx={nearest.x} cy="0" r="38" />
      <text x={nearest.x} y="150">P</text>

      <path class="f" d="M {aim.x} -78 L {aim.x + 78} 0 L {aim.x} 78 L {aim.x - 78} 0 Z" />
      <text x={aim.x} y="-130" class="onfield">F</text>

      <rect class="r" x={robot.x - 70} y={up(robot.y) - 70} width="140" height="140" rx="22" />
      <text x={robot.x} y={up(robot.y) + 2} class="r-text">R</text>
    </g>

    <text class="note off-note" x={robot.x + 45} y={up(robot.y / 2) + 25}>d</text>
    <text class="note reach-note" x={robot.x} y={Math.max(-830, up(robot.y) - targetR - 30)}>targetR</text>
    <text class="note ahead-note" x={(nearest.x + aim.x) / 2} y="95" text-anchor="middle">lookahead</text>
  </svg>

  <ul class="key" aria-label="What each part is">
    <li><i class="k-a"></i><b>A</b> previous waypoint</li>
    <li><i class="k-b"></i><b>B</b> target waypoint</li>
    <li><i class="k-r"></i><b>R</b> robot</li>
    <li><i class="k-p"></i><b>P</b> closest point on the line</li>
    <li><i class="k-f"></i><b>F</b> the point it steers at</li>
    <li><i class="k-circle"></i>inside it, the robot aims at B</li>
  </ul>
</section>

<section>
  <h2>Move the robot</h2>
  <div class="slider">
    <label for="geo-along">Along the line <output>{along.toFixed(0)} %</output></label>
    <input id="geo-along" type="range" min="0" max="100" step="1" bind:value={along} />
  </div>
  <div class="slider">
    <label for="geo-off">Off the line <output>{off.toFixed(0)} mm</output></label>
    <input id="geo-off" type="range" min="0" max="800" step="10" bind:value={off} />
  </div>

  <dl class="numbers">
    <div><dt>d, off the line</dt><dd><span class="figure">{nearest.distance.toFixed(0)} mm</span></dd></div>
    <div>
      <dt>Lookahead</dt>
      <dd>{targetR.toFixed(0)} + {targetT} × {nearest.distance.toFixed(0)} <span class="figure">= {lookahead.toFixed(0)} mm</span></dd>
    </div>
    <div>
      <dt>Steers at</dt>
      <dd>{#if atTarget}B, the target{:else}F, <span class="figure">{lookahead.toFixed(0)} mm</span> past P{/if}</dd>
    </div>
    <div>
      <dt>Distance to B</dt>
      <dd><span class="figure">{toTarget.toFixed(0)} mm</span>{#if inside}, inside targetR{/if}</dd>
    </div>
  </dl>
</section>

<section>
  <h2>Your values</h2>
  <div class="grid">
    <NumberInput label="targetR (mm)" value={targetR} min={0} onchange={(v) => app.setPursuit("targetR", v ?? 0)} />
    <NumberInput label="targetT" value={targetT} min={0} onchange={(v) => app.setPursuit("targetT", v ?? 0)} />
  </div>
  <p class="hint">
    targetR is how far ahead the robot aims. targetT makes that longer the further it is from the line,
    which pulls it back faster. These are the same values as under Pursuit values.
  </p>
  {#if lowTargetT}
    <p class="warn" role="status">
      <CircleAlert size={16} aria-hidden="true" />
      Keep targetT above 1.5, or the robot may not come back to the line.
    </p>
  {/if}
</section>

<style>
  section {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.6rem;
    padding: 0.9rem;
    border-bottom: 1px solid var(--line);
  }

  svg {
    width: 100%;
    height: auto;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--panel);
  }

  /* The picture is drawn in millimeters, so strokes keep their screen width. */
  line,
  path,
  circle,
  rect {
    vector-effect: non-scaling-stroke;
  }

  .reach {
    fill: color-mix(in oklab, var(--magenta) 10%, transparent);
    stroke: var(--magenta);
    stroke-width: 2px;
    stroke-dasharray: 6 5;
  }

  .leg {
    stroke: var(--magenta-text);
    stroke-width: 5px;
    stroke-linecap: round;
  }

  .off {
    stroke: var(--ink-soft);
    stroke-width: 2px;
    stroke-dasharray: 2 5;
    stroke-linecap: round;
  }

  .ahead {
    stroke: var(--live-ink);
    stroke-width: 9px;
    stroke-linecap: round;
    opacity: 0.55;
  }

  .steer {
    stroke: var(--ink);
    stroke-width: 2.5px;
  }

  .a {
    fill: var(--panel);
    stroke: var(--magenta-text);
    stroke-width: 3px;
  }

  .b {
    fill: var(--magenta);
    stroke: var(--panel);
    stroke-width: 3px;
  }

  .p {
    fill: var(--panel);
    stroke: var(--ink);
    stroke-width: 3px;
  }

  .f {
    fill: var(--lime);
    stroke: var(--ink);
    stroke-width: 3px;
    stroke-linejoin: round;
  }

  .r {
    fill: var(--night);
    stroke: var(--lime);
    stroke-width: 4px;
  }

  text {
    fill: var(--ink);
    font-family: var(--display);
    font-size: 100px;
    text-anchor: middle;
  }

  .mark .r-text {
    fill: var(--lime);
    font-size: 96px;
    dominant-baseline: central;
  }

  .mark .onfield {
    fill: var(--ink);
  }

  .note {
    font-family: "Montserrat Variable", sans-serif;
    font-size: 72px;
    font-weight: 700;
    fill: var(--ink-soft);
  }

  .reach-note {
    fill: var(--magenta-text);
  }

  .off-note {
    text-anchor: start;
  }

  .ahead-note {
    fill: var(--live-ink);
  }

  .key {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.3rem 0.8rem;
    font-size: 0.87rem;
    color: var(--ink-soft);
  }

  .key li {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }

  .key i {
    flex: none;
    width: 0.9rem;
    height: 0.9rem;
    box-sizing: border-box;
    border: 2px solid var(--ink);
    background: var(--panel);
  }

  .key b {
    font-family: var(--display);
    font-weight: 400;
    color: var(--ink);
  }

  .k-a {
    border-radius: 50%;
    border-color: var(--magenta-text) !important;
  }

  .k-b {
    border-radius: 50%;
    background: var(--magenta) !important;
    border-color: var(--magenta) !important;
  }

  .k-r {
    border-radius: 3px;
    background: var(--night) !important;
    border-color: var(--lime) !important;
  }

  .k-p {
    border-radius: 50%;
  }

  .k-f {
    transform: rotate(45deg) scale(0.8);
    background: var(--lime) !important;
  }

  .k-circle {
    border-radius: 50%;
    border-style: dashed !important;
    border-color: var(--magenta) !important;
    background: var(--accent-soft) !important;
  }

  .slider {
    display: grid;
    gap: 0.2rem;
  }

  .slider label {
    display: flex;
    justify-content: space-between;
    font-weight: 650;
    font-size: 0.87rem;
  }

  .slider output {
    font-variant-numeric: tabular-nums;
    color: var(--accent);
  }

  input[type="range"] {
    width: 100%;
    accent-color: var(--magenta-deep);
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

  /* Long values may wrap, but a number stays next to its unit. */
  .figure {
    white-space: nowrap;
  }

  .grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.45rem;
    align-items: end;
  }

  .warn {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.4rem 0.55rem;
    border-radius: var(--radius);
    background: var(--bad-soft);
    color: var(--bad);
    font-weight: 650;
    font-size: 0.87rem;
  }
</style>
