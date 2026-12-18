<script lang="ts">
  import { Eraser, FlipHorizontal2, FlipVertical2, Grid3x3, Plus } from "@lucide/svelte";
  import { FIELD_IMAGE, FIELD_IMAGE_OVERHANG, FIELD_SIZE, TILE_SIZE } from "../lib/config/defaults";
  import type { BasePoint } from "../lib/types";
  import { polylinePath } from "../lib/view/scene/svgPath";
  import { snapPoint } from "../lib/view/snap";
  import { createViewport } from "../lib/view/viewport";
  import mark from "../brand/kodikas-mark-magenta.svg";
  import { otherAlliance, otherHalf } from "../planner/mirror";
  import { toField, type PathDoc } from "../planner/model";
  import { useApp } from "./app.svelte";

  const app = useApp();
  const { project, link, playback } = app;
  /** One user unit is one millimeter; y points up. */
  const view = createViewport(FIELD_SIZE);
  const image = FIELD_IMAGE_OVERHANG * 2 + FIELD_SIZE;

  let svg: SVGSVGElement;
  /** What is being dragged: the start, or a waypoint's index. */
  let dragging: "start" | number | null = null;

  const screen = (p: BasePoint) => ({ x: view.x(p.x), y: view.y(p.y) });
  const pairs = (points: [number, number][]) => points.map(([x, y]) => screen({ x, y }));

  const start = $derived(project.doc.start);
  const robot = $derived(project.doc.drive);
  const places = $derived(project.doc.waypoints.map((w) => app.place(w)));
  const legs = $derived(places.length ? polylinePath([start, ...places].map(screen)) : "");
  /** The line the follower actually drives. */
  const driven = $derived(
    app.run.samples.length
      ? polylinePath([start, ...app.run.samples.map((s) => toField(start, s.x, s.y))].map(screen))
      : "",
  );
  const ghost = $derived.by(() => {
    const now = app.moment;
    const at = now ? toField(start, now.x, now.y) : start;
    return { ...screen(at), heading: start.heading + (now?.heading ?? 0) };
  });
  /** Where the simulated robot would coast to a stop, while it is moving. */
  const stop = $derived.by(() => {
    const now = app.moment;
    if (!now || Math.hypot(now.stopX - now.x, now.stopY - now.y) < 25) return null;
    return screen(toField(start, now.stopX, now.stopY));
  });

  /** The follower's working at the playback moment, drawn while the Geometry or Tune tab is open. */
  const working = $derived.by(() => {
    const now = app.moment;
    if (!now || (app.tab !== "Tune" && app.tab !== "Geometry")) return null;
    const at = (x: number, y: number) => screen(toField(start, x, y));
    return {
      from: at(now.fromX, now.fromY),
      to: at(now.targetX, now.targetY),
      robot: at(now.x, now.y),
      closest: at(now.closestX, now.closestY),
      aim: at(now.aimX, now.aimY),
      reach: project.doc.pursuit.targetR,
    };
  });

  /** The trail as path data, lifting the pen where it breaks. */
  const trailPath = $derived.by(() => {
    let d = "";
    let pen = "M";
    for (const point of link.trail) {
      if (!point) {
        pen = "M";
        continue;
      }
      d += `${pen} ${view.x(point[0])} ${view.y(point[1])} `;
      pen = "L";
    }
    return d;
  });

  let now = $state(performance.now());
  $effect(() => {
    const timer = setInterval(() => (now = performance.now()), 500);
    return () => clearInterval(timer);
  });
  const stale = $derived(
    link.state !== "live" || link.lastTelemetry === null || now - link.lastTelemetry > 1000,
  );

  function fieldPoint(event: MouseEvent): BasePoint {
    const matrix = svg.getScreenCTM()!.inverse();
    const at = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix);
    return snapPoint(
      { x: view.x.invert(at.x), y: view.y.invert(at.y) },
      { snapToGrid: app.snap, showGrid: app.snap, gridSize: TILE_SIZE / 4 },
    );
  }

  const whole = ({ x, y }: BasePoint) => ({ x: Math.round(x), y: Math.round(y) });

  function moved(target: "start" | number, point: BasePoint) {
    return target === "start"
      ? (doc: PathDoc) => ({ ...doc, start: { ...doc.start, ...whole(point) } })
      : app.editWaypoint(target, app.local(point));
  }

  function grab(event: PointerEvent, target: "start" | number) {
    if (event.button !== 0) return;
    event.stopPropagation();
    if (target !== "start") app.select(target);
    dragging = target;
    svg.setPointerCapture(event.pointerId);
  }

  function drag(event: PointerEvent) {
    if (dragging !== null) project.preview(moved(dragging, fieldPoint(event)));
  }

  function release() {
    if (dragging === null) return;
    dragging = null;
    project.commit();
  }

  function nudge(event: KeyboardEvent, target: "start" | number, from: BasePoint) {
    const step = event.shiftKey ? 1 : 10;
    const move: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
    };
    if (target !== "start" && (event.key === "Delete" || event.key === "Backspace")) {
      event.preventDefault();
      app.removeWaypoint(target);
      return;
    }
    const delta = move[event.key];
    if (!delta) return;
    event.preventDefault();
    const next = snapPoint(
      { x: from.x + delta[0], y: from.y + delta[1] },
      { snapToGrid: false, showGrid: false, gridSize: 0 },
    );
    project.apply(moved(target, next), { coalesce: `nudge-${target}` });
  }

  const at = (p: BasePoint) => `${p.x.toFixed(0)}, ${p.y.toFixed(0)}`;
  /** SVG turns clockwise; field headings turn counterclockwise. */
  const turn = (heading: number) => `rotate(${-heading})`;
</script>

<div class="field">
  <div class="tools" role="toolbar" aria-label="Field tools">
    <button class="btn" onclick={() => app.addWaypoint()}>
      <Plus size={16} aria-hidden="true" /> Waypoint
    </button>
    <button class="btn" aria-pressed={app.snap} onclick={() => (app.snap = !app.snap)}>
      <Grid3x3 size={16} aria-hidden="true" /> Snap
    </button>
    <button
      class="btn"
      disabled={project.doc.waypoints.length === 0}
      onclick={() => app.mirror("leftRight")}
      title="Mirror the whole path to the {otherAlliance(project.doc)} side. Press again, or Undo, to go back."
    >
      <FlipHorizontal2 size={16} aria-hidden="true" /> To {otherAlliance(project.doc)}
    </button>
    <button
      class="btn"
      disabled={project.doc.waypoints.length === 0}
      onclick={() => app.mirror("topBottom")}
      title="Flip the whole path to the {otherHalf(project.doc)} half of the field. Press again, or Undo, to go back."
    >
      <FlipVertical2 size={16} aria-hidden="true" /> To {otherHalf(project.doc)} half
    </button>
    <button class="btn" onclick={() => link.clearTrail()} disabled={link.trail.length === 0}>
      <Eraser size={16} aria-hidden="true" /> Clear trail
    </button>
    <ul class="key" aria-label="Line key">
      <li><i class="legs"></i>Legs</li>
      <li><i class="driven"></i>Pursuit drives</li>
      <li><i class="sent"></i>Robot's path</li>
      <li><i class="trail"></i>Robot has driven</li>
      {#if working}
        <li><i class="aim"></i>Steers at</li>
        <li><i class="closest"></i>Closest on the line</li>
      {/if}
    </ul>
  </div>

  <div class="square">
    <!-- Pointer editing here has keyboard equivalents on each point and in the Path tab. -->
    <svg
      bind:this={svg}
      viewBox="0 0 {FIELD_SIZE} {FIELD_SIZE}"
      role="group"
      aria-label="BIOBUZZ field. Double-click to add a waypoint."
      onpointermove={drag}
      onpointerup={release}
      onpointercancel={release}
      ondblclick={(e) => app.addWaypoint(fieldPoint(e))}
    >
      <image
        href={FIELD_IMAGE}
        x={-FIELD_IMAGE_OVERHANG}
        y={-FIELD_IMAGE_OVERHANG}
        width={image}
        height={image}
      />

      {#if driven}
        <path class="casing" d={driven} />
        <path class="driven" d={driven} />
      {/if}
      {#if legs}
        <path class="legs" d={legs} />
      {/if}

      {#each link.paths as path (path.id)}
        <path class="sent" d={polylinePath(pairs(path.points))} />
      {/each}
      {#if link.trail.length > 1}
        <path class="trail-edge" d={trailPath} />
        <path class="trail" d={trailPath} />
      {/if}

      {#if working}
        <circle class="reach" cx={working.robot.x} cy={working.robot.y} r={working.reach} />
        <line class="leg" x1={working.from.x} y1={working.from.y} x2={working.to.x} y2={working.to.y} />
        <line class="off" x1={working.robot.x} y1={working.robot.y} x2={working.closest.x} y2={working.closest.y} />
        <line class="ahead" x1={working.closest.x} y1={working.closest.y} x2={working.aim.x} y2={working.aim.y} />
        <line class="steer" x1={working.robot.x} y1={working.robot.y} x2={working.aim.x} y2={working.aim.y} />
        <circle class="closest" cx={working.closest.x} cy={working.closest.y} r="26" />
        <path class="aim" d="M {working.aim.x} {working.aim.y - 52} L {working.aim.x + 52} {working.aim.y} L {working.aim.x} {working.aim.y + 52} L {working.aim.x - 52} {working.aim.y} Z" />
      {/if}

      <g class="ghost" transform="translate({ghost.x} {ghost.y}) {turn(ghost.heading)}">
        <rect x={-robot.length / 2} y={-robot.width / 2} width={robot.length} height={robot.width} rx="38" />
        <path d="M 0 0 H {robot.length / 2}" />
      </g>
      {#if stop && playback.seconds > 0}
        <circle class="stop" cx={stop.x} cy={stop.y} r="50" />
      {/if}

      {#if link.pose}
        {@const pose = screen(link.pose)}
        <g class="live" class:stale transform="translate({pose.x} {pose.y}) {turn((link.pose.heading * 180) / Math.PI)}">
          <rect x={-robot.length / 2} y={-robot.width / 2} width={robot.length} height={robot.width} rx="55" />
          <image
            href={mark}
            x={-robot.width * 0.22}
            y={-robot.length * 0.33}
            width={robot.width * 0.44}
            height={robot.length * 0.66}
            transform="rotate(90)"
          />
          <path d="M {robot.length / 2 - 80} {-70} L {robot.length / 2} 0 L {robot.length / 2 - 80} 70 Z" />
        </g>
      {/if}

      {#each [screen(start)] as p (0)}
        <g
          class="point start"
          transform="translate({p.x} {p.y})"
          role="button"
          tabindex="0"
          aria-label="Start at {at(start)}, facing {start.heading} degrees. Arrow keys move it."
          onpointerdown={(e) => grab(e, "start")}
          onkeydown={(e) => nudge(e, "start", start)}
          ondblclick={(e) => e.stopPropagation()}
        >
          <circle class="hit" r="92" />
          <path class="facing" d="M 0 0 H 140" transform={turn(start.heading)} />
          <rect x="-54" y="-54" width="108" height="108" rx="15" />
        </g>
      {/each}

      {#each places as place, index (index)}
        {@const p = screen(place)}
        {@const heading = project.doc.waypoints[index]?.heading}
        <g
          class="point end"
          class:selected={app.selected === index}
          transform="translate({p.x} {p.y})"
          role="button"
          tabindex="0"
          aria-label="Waypoint {index + 1} at {at(place)}. Arrow keys move it, Delete removes it."
          onpointerdown={(e) => grab(e, index)}
          onkeydown={(e) => nudge(e, index, place)}
          onfocus={() => app.select(index)}
          ondblclick={(e) => e.stopPropagation()}
        >
          <circle class="hit" r="92" />
          {#if heading !== null && heading !== undefined}
            <path class="facing" d="M 0 0 H 140" transform={turn(start.heading + heading)} />
          {/if}
          <circle class="dot" r="64" />
          <text dy="2">{index + 1}</text>
        </g>
      {/each}
    </svg>
  </div>
</div>

<style>
  .field {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    padding: 0.5rem 0.75rem 0.4rem;
    gap: 0.45rem;
  }

  .tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem;
  }

  .tools :global(.btn) {
    padding: 0 0.55rem;
    font-size: 0.84rem;
  }

  .key {
    display: flex;
    flex-wrap: wrap;
    gap: 0.65rem;
    margin-left: auto;
    font-size: 0.8rem;
    color: var(--ink-soft);
  }

  .key li {
    display: flex;
    align-items: center;
    gap: 0.3rem;
    white-space: nowrap;
  }

  .key i {
    width: 1.1rem;
    border-top: 2px solid var(--ink);
  }

  .key i.driven {
    border-top: 4px solid var(--accent);
  }

  .key i.sent {
    border-top: 3px dashed var(--live-ink);
  }

  .key i.aim {
    width: 0.8rem;
    height: 0.8rem;
    border: 2px solid var(--ink);
    background: var(--lime);
    transform: rotate(45deg) scale(0.85);
  }

  .key i.closest {
    width: 0.7rem;
    height: 0.7rem;
    border: 2px solid var(--ink);
    border-radius: 50%;
    background: var(--panel);
  }

  .key i.trail {
    height: 7px;
    border: 1px solid var(--live-ink);
    border-radius: 4px;
    background: var(--live);
  }

  .square {
    flex: 1;
    min-height: 0;
    container-type: size;
    display: grid;
    place-items: center;
  }

  svg {
    width: min(100cqw, 100cqh);
    height: min(100cqw, 100cqh);
    border: 2px solid var(--ink);
    border-radius: 3px;
    background: var(--panel);
    touch-action: none;
    user-select: none;
  }

  /* In the dark theme the picture is inverted: white tiles turn gray and the dark grid lines turn near white. The hues are turned back so red stays red, and the contrast is eased so the tiles are gray rather than black. */
  :global(:root[data-theme="dark"]) image {
    filter: invert(1) hue-rotate(180deg) contrast(0.55) brightness(1.15);
  }

  path {
    fill: none;
    stroke-linecap: round;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }

  path.casing {
    stroke: var(--panel);
    stroke-width: 7px;
    opacity: 0.85;
  }

  path.driven {
    stroke: var(--accent);
    stroke-width: 4px;
  }

  path.legs {
    stroke: var(--ink);
    stroke-width: 1.5px;
  }

  path.sent {
    stroke: var(--live-ink);
    stroke-width: 3px;
    stroke-dasharray: 7 6;
  }

  /* Lime alone barely shows on a white field, so it gets a darker edge. */
  path.trail-edge {
    stroke: var(--live-ink);
    stroke-width: 7px;
    opacity: 0.55;
  }

  path.trail {
    stroke: var(--live);
    stroke-width: 4.5px;
  }

  .ghost rect {
    fill: color-mix(in oklab, var(--accent) 12%, transparent);
    stroke: var(--accent);
    stroke-width: 1.5px;
    stroke-dasharray: 5 3;
    vector-effect: non-scaling-stroke;
  }

  .ghost path {
    stroke: var(--accent);
    stroke-width: 2px;
  }

  circle,
  line {
    vector-effect: non-scaling-stroke;
  }

  .reach {
    fill: color-mix(in oklab, var(--magenta) 8%, transparent);
    stroke: var(--magenta);
    stroke-width: 1.5px;
    stroke-dasharray: 6 5;
  }

  .leg {
    stroke: var(--magenta-deep);
    stroke-width: 3px;
    stroke-linecap: round;
    opacity: 0.55;
  }

  .off {
    stroke: var(--ink-soft);
    stroke-width: 1.5px;
    stroke-dasharray: 2 4;
  }

  .ahead {
    stroke: var(--live-ink);
    stroke-width: 7px;
    stroke-linecap: round;
    opacity: 0.5;
  }

  .steer {
    stroke: var(--ink);
    stroke-width: 2px;
  }

  circle.closest {
    fill: var(--panel);
    stroke: var(--ink);
    stroke-width: 2px;
  }

  path.aim {
    fill: var(--lime);
    stroke: var(--ink);
    stroke-width: 2px;
    stroke-linejoin: round;
  }

  .stop {
    fill: var(--panel);
    stroke: var(--accent);
    stroke-width: 2px;
    vector-effect: non-scaling-stroke;
  }

  .live rect {
    fill: var(--live);
    stroke: var(--ink);
    stroke-width: 2.5px;
    vector-effect: non-scaling-stroke;
  }

  .live path {
    fill: var(--ink);
  }

  .live.stale image {
    opacity: 0.35;
  }

  .live.stale rect {
    fill: color-mix(in oklab, var(--line-strong) 35%, transparent);
    stroke: var(--ink-soft);
    stroke-dasharray: 2 3;
  }

  .point {
    cursor: grab;
    outline: none;
  }

  .point:active {
    cursor: grabbing;
  }

  .hit {
    fill: transparent;
  }

  .point :is(.dot, rect) {
    fill: var(--panel);
    stroke: var(--ink);
    stroke-width: 2px;
    vector-effect: non-scaling-stroke;
  }

  .point .facing {
    stroke: var(--ink);
    stroke-width: 3px;
  }

  .point.start rect {
    fill: var(--ink);
    stroke: var(--panel);
  }

  .point.end text {
    fill: var(--ink);
    font-size: 74px;
    font-weight: 750;
    font-variant-numeric: tabular-nums;
    text-anchor: middle;
    dominant-baseline: central;
    pointer-events: none;
  }

  .point.selected .dot {
    fill: var(--accent);
    stroke: var(--panel);
  }

  .point.selected .facing {
    stroke: var(--accent);
  }

  .point.end.selected text {
    fill: var(--on-accent);
  }

  .point:focus-visible .hit {
    fill: color-mix(in oklab, var(--accent) 22%, transparent);
    stroke: var(--accent);
    stroke-width: 2px;
    vector-effect: non-scaling-stroke;
  }
</style>
