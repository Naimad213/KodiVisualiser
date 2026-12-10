<script lang="ts">
  import { Eraser, Grid3x3, Plus } from "@lucide/svelte";
  import { AVAILABLE_FIELD_MAPS, FIELD_IMAGE_OVERHANG, FIELD_SIZE, TILE_SIZE } from "../core/config/defaults";
  import { segmentStroke } from "../core/lib/scene/stroke";
  import { updatePoint, type PointAddress } from "../core/model/commands";
  import type { BasePoint } from "../core/types";
  import { flattenToAtomicSegments } from "../core/utils/pathTraversal";
  import { fieldMapSource } from "../core/view/fieldMap";
  import { polylinePath, strokePath } from "../core/view/scene/svgPath";
  import { snapPoint } from "../core/view/snap";
  import { createViewport } from "../core/view/viewport";
  import { useApp } from "./app.svelte";

  const app = useApp();
  const { project, editor, playback, link } = app;
  /** One user unit is one inch; y points up. */
  const view = createViewport(FIELD_SIZE);
  const image = FIELD_IMAGE_OVERHANG * 2 + FIELD_SIZE;

  let svg: SVGSVGElement;
  let dragging: PointAddress | null = null;

  const screen = (p: BasePoint) => ({ x: view.x(p.x), y: view.y(p.y) });
  const pairs = (points: [number, number][]) => points.map(([x, y]) => screen({ x, y }));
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

  const segments = $derived(flattenToAtomicSegments(project.doc.startPoint, project.doc.lines));
  const strokes = $derived(
    segments.map((segment) => {
      const stroke = segmentStroke(segment.curve);
      return {
        id: segment.line.id,
        end: segment.line.endPoint,
        d: strokePath(
          stroke.kind === "line"
            ? { ...stroke, from: screen(stroke.from), to: screen(stroke.to) }
            : stroke.kind === "cubic"
              ? {
                  kind: "cubic",
                  from: screen(stroke.from),
                  control1: screen(stroke.control1),
                  control2: screen(stroke.control2),
                  to: screen(stroke.to),
                }
              : { kind: "polyline", points: stroke.points.map(screen) },
        ),
      };
    }),
  );
  const selected = $derived(editor.selectedLine);
  const inner = $derived(
    selected ? (selected.throughPoints?.length ? selected.throughPoints : selected.controlPoints) : [],
  );
  /** The selected path's start, inner points and end, joined as handles. */
  const handleLine = $derived.by(() => {
    if (!selected || inner.length === 0) return "";
    const start = segments.find((s) => s.line.id === selected.id)?.start;
    return start ? polylinePath([start, ...inner, selected.endPoint].map(screen)) : "";
  });
  const ghost = $derived(playback.robotPose);
  const robot = $derived(app.robotSettings);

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

  const rounded = ({ x, y }: BasePoint) => ({
    x: Math.round(x * 10) / 10,
    y: Math.round(y * 10) / 10,
  });

  function pick(address: PointAddress) {
    if (address.kind === "path") editor.selectPoint(address.lineId, address.index);
  }

  function lockedAt(address: PointAddress): boolean {
    if (address.kind === "start") return Boolean(project.doc.startPoint.locked);
    if (address.kind !== "path") return true;
    const segment = segments.find((s) => s.line.id === address.lineId)?.line;
    if (!segment) return true;
    const points = segment.throughPoints?.length ? segment.throughPoints : segment.controlPoints;
    const point = address.index === 0 ? segment.endPoint : points[address.index - 1];
    return Boolean(segment.locked || point?.locked);
  }

  function grab(event: PointerEvent, address: PointAddress) {
    if (event.button !== 0) return;
    event.stopPropagation();
    pick(address);
    if (lockedAt(address)) return;
    dragging = address;
    svg.setPointerCapture(event.pointerId);
  }

  function drag(event: PointerEvent) {
    if (dragging) project.preview(updatePoint(dragging, rounded(fieldPoint(event))));
  }

  function release() {
    if (!dragging) return;
    dragging = null;
    project.commit();
  }

  function nudge(event: KeyboardEvent, address: PointAddress, at: BasePoint) {
    const step = event.shiftKey ? 0.1 : 1;
    const move: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
    };
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      pick(address);
      editor.deleteSelectedPoint();
      return;
    }
    const delta = move[event.key];
    if (!delta || lockedAt(address)) return;
    event.preventDefault();
    const next = snapPoint(
      { x: at.x + delta[0], y: at.y + delta[1] },
      { snapToGrid: false, showGrid: false, gridSize: 0 },
    );
    project.apply(updatePoint(address, rounded(next)), { coalesce: JSON.stringify(address) });
  }

  function addAt(event: MouseEvent) {
    editor.addPathAt(rounded(fieldPoint(event)));
  }

  const at = (p: BasePoint) => `${p.x.toFixed(1)}, ${p.y.toFixed(1)}`;
</script>

<div class="field">
  <div class="tools" role="toolbar" aria-label="Field tools">
    <button class="btn" onclick={() => editor.addPath()}>
      <Plus size={16} aria-hidden="true" /> Path
    </button>
    <button class="btn" aria-pressed={app.snap} onclick={() => (app.snap = !app.snap)}>
      <Grid3x3 size={16} aria-hidden="true" /> Snap
    </button>
    <button class="btn" onclick={() => link.clearTrail()} disabled={link.trail.length === 0}>
      <Eraser size={16} aria-hidden="true" /> Clear trail
    </button>
    <label>
      <span class="visually-hidden">Field</span>
      <select value={app.settings.fieldMap} onchange={(e) => app.setField(e.currentTarget.value)}>
        {#each AVAILABLE_FIELD_MAPS.filter((map) => map.value !== "custom") as map (map.value)}
          <option value={map.value}>{map.label}</option>
        {/each}
      </select>
    </label>
    <ul class="key" aria-label="Line key">
      <li><i class="plan"></i>Plan</li>
      <li><i class="sent"></i>Robot's path</li>
      <li><i class="trail"></i>Driven</li>
    </ul>
  </div>

  <div class="square">
    <!-- Pointer editing here has keyboard equivalents on each point and in the Path tab. -->
    <svg
      bind:this={svg}
      viewBox="0 0 {FIELD_SIZE} {FIELD_SIZE}"
      role="group"
      aria-label="Field map. Double-click to add a path."
      onpointermove={drag}
      onpointerup={release}
      onpointercancel={release}
      ondblclick={addAt}
    >
      <image
        href={fieldMapSource(app.settings, "light")}
        x={-FIELD_IMAGE_OVERHANG}
        y={-FIELD_IMAGE_OVERHANG}
        width={image}
        height={image}
      />

      <g class="plan" class:focused={selected}>
        {#each strokes as stroke (stroke.id)}
          <path class="casing" d={stroke.d} />
          <path
            class="path"
            class:selected={editor.selectedPathIds.includes(stroke.id)}
            d={stroke.d}
          />
        {/each}
      </g>

      {#each link.paths as path (path.id)}
        <path class="sent" d={polylinePath(pairs(path.points))} />
      {/each}
      {#if link.trail.length > 1}
        <path class="trail" d={trailPath} />
      {/if}

      <g
        class="ghost"
        transform="translate({view.x(ghost.x)} {view.y(ghost.y)}) rotate({-ghost.heading})"
      >
        <rect x={-robot.rLength / 2} y={-robot.rWidth / 2} width={robot.rLength} height={robot.rWidth} rx="1.5" />
        <path d="M 0 0 H {robot.rLength / 2}" />
      </g>

      {#if link.pose}
        {@const pose = screen(link.pose)}
        <g
          class="live"
          class:stale
          transform="translate({pose.x} {pose.y}) rotate({(-link.pose.heading * 180) / Math.PI})"
        >
          <rect x={-robot.rLength / 2} y={-robot.rWidth / 2} width={robot.rLength} height={robot.rWidth} rx="1.5" />
          <path d="M {robot.rLength / 2 - 4} {-3.5} L {robot.rLength / 2} 0 L {robot.rLength / 2 - 4} 3.5 Z" />
        </g>
      {/if}

      {#if handleLine}
        <path class="handle-line" d={handleLine} />
      {/if}

      {#each [project.doc.startPoint] as start (0)}
        {@const p = screen(start)}
        <g
          class="point start"
          transform="translate({p.x} {p.y})"
          role="button"
          tabindex="0"
          aria-label="Start point at {at(start)}. Arrow keys move it."
          onpointerdown={(e) => grab(e, { kind: "start" })}
          onkeydown={(e) => nudge(e, { kind: "start" }, start)}
          ondblclick={(e) => e.stopPropagation()}
        >
          <circle class="hit" r="3.6" />
          <rect x="-2.1" y="-2.1" width="4.2" height="4.2" rx="0.6" />
        </g>
      {/each}

      {#each strokes as stroke, index (stroke.id)}
        {@const p = screen(stroke.end)}
        <g
          class="point end"
          class:selected={editor.selectedPathIds.includes(stroke.id)}
          transform="translate({p.x} {p.y})"
          role="button"
          tabindex="0"
          aria-label="End of path {index + 1} at {at(stroke.end)}. Arrow keys move it."
          onpointerdown={(e) => grab(e, { kind: "path", lineId: stroke.id, index: 0 })}
          onkeydown={(e) => nudge(e, { kind: "path", lineId: stroke.id, index: 0 }, stroke.end)}
          onfocus={() => pick({ kind: "path", lineId: stroke.id, index: 0 })}
          ondblclick={(e) => e.stopPropagation()}
        >
          <circle class="hit" r="3.6" />
          <circle class="dot" r="2.5" />
          <text dy="0.05">{index + 1}</text>
        </g>
      {/each}

      {#if selected}
        {#each inner as point, i (i)}
          {@const p = screen(point)}
          <g
            class="point control"
            class:selected={editor.selectedPointIndex === i + 1}
            transform="translate({p.x} {p.y})"
            role="button"
            tabindex="0"
            aria-label="Curve point {i + 1} at {at(point)}. Arrow keys move it, Delete removes it."
            onpointerdown={(e) => grab(e, { kind: "path", lineId: selected.id, index: i + 1 })}
            onkeydown={(e) => nudge(e, { kind: "path", lineId: selected.id, index: i + 1 }, point)}
            onfocus={() => pick({ kind: "path", lineId: selected.id, index: i + 1 })}
            ondblclick={(e) => e.stopPropagation()}
          >
            <circle class="hit" r="3.2" />
            <rect x="-1.4" y="-1.4" width="2.8" height="2.8" transform="rotate(45)" />
          </g>
        {/each}
      {/if}
    </svg>
  </div>
</div>

<style>
  .field {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    padding: 0.6rem 0.75rem 0.4rem;
    gap: 0.5rem;
  }

  .tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
  }

  .key {
    display: flex;
    gap: 0.9rem;
    margin-left: auto;
    font-size: 0.87rem;
    color: var(--ink-soft);
  }

  .key li {
    display: flex;
    align-items: center;
    gap: 0.35rem;
  }

  .key i {
    width: 1.5rem;
    border-top: 3px solid var(--accent);
  }

  .key i.sent {
    border-top: 3px dashed var(--live-ink);
  }

  .key i.trail {
    border-top: 5px solid color-mix(in oklab, var(--live) 55%, transparent);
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

  path {
    fill: none;
    stroke-linecap: round;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }

  .plan .casing {
    stroke: var(--panel);
    stroke-width: 7px;
    opacity: 0.85;
  }

  .plan .path {
    stroke: var(--ink);
    stroke-width: 2.5px;
  }

  /* With one path selected, the others step back. */
  .plan.focused .path:not(.selected) {
    stroke: var(--line-strong);
  }

  .plan .path.selected {
    stroke: var(--accent);
    stroke-width: 4px;
  }

  path.sent {
    stroke: var(--live-ink);
    stroke-width: 3px;
    stroke-dasharray: 7 6;
  }

  path.trail {
    stroke: var(--live);
    stroke-width: 6px;
    opacity: 0.55;
  }

  .handle-line {
    stroke: var(--accent);
    stroke-width: 1px;
    stroke-dasharray: 3 3;
  }

  .ghost rect {
    fill: color-mix(in oklab, var(--accent) 10%, transparent);
    stroke: var(--accent);
    stroke-width: 1.5px;
    stroke-dasharray: 5 3;
    vector-effect: non-scaling-stroke;
  }

  .ghost path {
    stroke: var(--accent);
    stroke-width: 2px;
  }

  .live rect {
    fill: color-mix(in oklab, var(--live) 55%, transparent);
    stroke: oklch(0.3 0.09 152);
    stroke-width: 2.5px;
    vector-effect: non-scaling-stroke;
  }

  .live path {
    fill: oklch(0.2 0.07 152);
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

  .point.start rect {
    fill: var(--ink);
    stroke: var(--panel);
  }

  .point.end text {
    fill: var(--ink);
    font-size: 2.9px;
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

  .point.end.selected text {
    fill: var(--on-accent);
  }

  .point.control rect {
    stroke: var(--accent);
  }

  .point.control.selected rect {
    fill: var(--accent);
  }

  .point:focus-visible .hit {
    fill: color-mix(in oklab, var(--accent) 22%, transparent);
    stroke: var(--accent);
    stroke-width: 2px;
    vector-effect: non-scaling-stroke;
  }
</style>
