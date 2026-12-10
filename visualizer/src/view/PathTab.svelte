<script lang="ts">
  import { ArrowDown, ArrowUp, Plus, Trash2 } from "@lucide/svelte";
  import { FIELD_SIZE } from "../core/config/defaults";
  import {
    removePath,
    updatePathById,
    updatePoint,
    updateSegment,
    updateStartPoint,
  } from "../core/model/commands";
  import type { AtomicPath, Heading, PathListItem, RobotConfig } from "../core/types";
  import { segmentHeadingAt } from "../core/utils/headingInterpolation";
  import { atomicSegments, flattenToAtomicSegments } from "../core/utils/pathTraversal";
  import { useApp } from "./app.svelte";
  import NumberInput from "./NumberInput.svelte";

  const app = useApp();
  const { project, editor } = app;

  const start = $derived(project.doc.startPoint);
  const segment = $derived(editor.selectedLine);
  const robot = $derived(app.robotSettings);
  const onField = { min: 0, max: FIELD_SIZE };
  const onlyPath = $derived(atomicSegments(project.doc.lines).length <= 1);

  const numbers = $derived(
    new Map(atomicSegments(project.doc.lines).map((line, index) => [line.id, index + 1])),
  );

  function rename(name: string) {
    const id = editor.primarySelectedId;
    if (id) project.apply(updatePathById(id, (path) => ({ ...path, name })));
  }

  /** New heading values continue from how the path turns now. */
  function setHeadingType(type: string) {
    if (!segment) return;
    const all = flattenToAtomicSegments(start, project.doc.lines);
    const index = all.findIndex((s) => s.line.id === segment.id);
    const from = Math.round(segmentHeadingAt(all, index, 0));
    const to = Math.round(segmentHeadingAt(all, index, 1));
    const heading: Heading =
      type === "linear"
        ? { type: "linear", startDeg: from, endDeg: to }
        : type === "constant"
          ? { type: "constant", degrees: to }
          : { type: "tangential", reverse: false };
    setHeading(heading);
  }

  function setHeading(heading: Heading) {
    if (segment) {
      project.apply(updateSegment(segment.id, (line: AtomicPath) => ({ ...line, heading })));
    }
  }

  function movePoint(index: number, patch: { x?: number; y?: number }) {
    if (segment) project.apply(updatePoint({ kind: "path", lineId: segment.id, index }, patch));
  }

  function removeCurvePoint(index: number) {
    if (!segment) return;
    editor.selectPoint(segment.id, index);
    editor.deleteSelectedPoint();
  }

  function remove(id: string) {
    const order = editor.displayOrderIds;
    const at = order.indexOf(id);
    project.apply(removePath(id));
    const rest = editor.displayOrderIds;
    const next = rest[Math.min(at, rest.length - 1)];
    editor.select(next ? [next] : []);
  }

  function setRobot(key: keyof RobotConfig, value: number) {
    project.apply((doc) => ({ ...doc, robot: { ...doc.robot, [key]: value } }));
  }

  const robotFields: [keyof RobotConfig, string, number][] = [
    ["forwardVelocity", "Forward speed (in/s)", 1],
    ["strafeVelocity", "Strafe speed (in/s)", 1],
    ["maxAcceleration", "Acceleration (in/s²)", 1],
    ["maxDeceleration", "Deceleration (in/s²)", 1],
    ["rLength", "Robot length (in)", 4],
    ["rWidth", "Robot width (in)", 4],
  ];
</script>

{#snippet rows(items: PathListItem[], depth: number)}
  {#each items as item, index (item.id)}
    <li>
      <div class="row" class:selected={editor.selectedPathIds.includes(item.id)} style:padding-left="{depth * 1.1}rem">
        <button class="choose" aria-pressed={editor.selectedPathIds.includes(item.id)} onclick={() => editor.selectFromList(item.id)}>
          <span class="number">{numbers.get(item.id) ?? ""}</span>
          <span class="label">{item.name}</span>
          {#if item.kind === "atomic"}
            <span class="end">{item.x}, {item.y}</span>
          {/if}
        </button>
        <button class="btn icon quiet" aria-label="Move {item.name} up" disabled={index === 0} onclick={() => editor.reorderPath(item.id, items[index - 1].id, "before")}>
          <ArrowUp size={15} aria-hidden="true" />
        </button>
        <button class="btn icon quiet" aria-label="Move {item.name} down" disabled={index === items.length - 1} onclick={() => editor.reorderPath(item.id, items[index + 1].id, "after")}>
          <ArrowDown size={15} aria-hidden="true" />
        </button>
        <button class="btn icon quiet" aria-label="Delete {item.name}" disabled={onlyPath && item.kind === "atomic"} onclick={() => remove(item.id)}>
          <Trash2 size={15} aria-hidden="true" />
        </button>
      </div>
      {#if item.kind === "compound"}
        <ul>{@render rows(item.children, depth + 1)}</ul>
      {/if}
    </li>
  {/each}
{/snippet}

<section>
  <h2>Start</h2>
  <div class="grid three">
    <NumberInput label="X" value={start.x} {...onField} onchange={(x) => project.apply(updateStartPoint({ x }))} />
    <NumberInput label="Y" value={start.y} {...onField} onchange={(y) => project.apply(updateStartPoint({ y }))} />
    <NumberInput label="Heading (°)" value={start.headingDeg} onchange={(headingDeg) => project.apply(updateStartPoint({ headingDeg }))} />
  </div>
</section>

<section>
  <header>
    <h2>Paths</h2>
    <button class="btn" onclick={() => editor.addPath()}>
      <Plus size={15} aria-hidden="true" /> Add path
    </button>
  </header>
  {#if editor.pathListItems.length > 0}
    <ul class="list">{@render rows(editor.pathListItems, 0)}</ul>
  {:else}
    <p class="hint">No paths yet. Add one, or double-click the field.</p>
  {/if}
</section>

{#if segment}
  <section>
    <h2>Path {numbers.get(segment.id)}</h2>
    <label class="text">
      <span>Name</span>
      <input value={segment.name ?? ""} placeholder="Path {numbers.get(segment.id)}" onchange={(e) => rename(e.currentTarget.value)} />
    </label>

    <div class="grid three">
      <NumberInput label="End X" value={segment.endPoint.x} {...onField} disabled={segment.locked} onchange={(x) => movePoint(0, { x })} />
      <NumberInput label="End Y" value={segment.endPoint.y} {...onField} disabled={segment.locked} onchange={(y) => movePoint(0, { y })} />
    </div>

    <h3>{segment.throughPoints?.length ? "Points the curve passes through" : "Control points"}</h3>
    {#each segment.throughPoints?.length ? segment.throughPoints : segment.controlPoints as point, i (i)}
      <div class="grid three">
        <NumberInput label="X {i + 1}" value={point.x} {...onField} disabled={segment.locked || point.locked} onchange={(x) => movePoint(i + 1, { x })} />
        <NumberInput label="Y {i + 1}" value={point.y} {...onField} disabled={segment.locked || point.locked} onchange={(y) => movePoint(i + 1, { y })} />
        <button class="btn icon quiet bottom" aria-label="Remove point {i + 1}" disabled={segment.locked || point.locked} onclick={() => removeCurvePoint(i + 1)}>
          <Trash2 size={15} aria-hidden="true" />
        </button>
      </div>
    {/each}
    {#if !segment.throughPoints?.length}
      <button class="btn start-aligned" disabled={segment.locked} onclick={() => editor.addControlPoint()}>
        <Plus size={15} aria-hidden="true" /> Control point
      </button>
    {/if}

    <h3>Heading</h3>
    {#if segment.heading.type === "piecewise"}
      <p class="hint">This path has a piecewise heading. It is kept as it is and exported, but cannot be edited here.</p>
    {:else}
      <label class="text">
        <span>Follows</span>
        <select value={segment.heading.type} onchange={(e) => setHeadingType(e.currentTarget.value)}>
          <option value="tangential">The direction of travel</option>
          <option value="constant">One angle</option>
          <option value="linear">A turn from one angle to another</option>
        </select>
      </label>
      {#if segment.heading.type === "tangential"}
        <label class="check">
          <input type="checkbox" checked={segment.heading.reverse} onchange={(e) => setHeading({ type: "tangential", reverse: e.currentTarget.checked })} />
          Drive backwards
        </label>
      {:else if segment.heading.type === "constant"}
        <div class="grid three">
          <NumberInput label="Angle (°)" value={segment.heading.degrees} onchange={(degrees) => setHeading({ type: "constant", degrees })} />
        </div>
      {:else}
        {@const turn = segment.heading}
        <div class="grid three">
          <NumberInput label="Start (°)" value={turn.startDeg} onchange={(startDeg) => setHeading({ ...turn, startDeg })} />
          <NumberInput label="End (°)" value={turn.endDeg} onchange={(endDeg) => setHeading({ ...turn, endDeg })} />
        </div>
      {/if}
    {/if}
  </section>
{/if}

<section>
  <details>
    <summary><h2>Robot</h2></summary>
    <p class="hint">Used to time playback and draw the robot. Saved with the file.</p>
    <div class="grid two">
      {#each robotFields as [key, label, min] (key)}
        <NumberInput {label} value={robot[key] ?? 0} {min} onchange={(value) => setRobot(key, value)} />
      {/each}
    </div>
  </details>
</section>

<style>
  section {
    display: grid;
    gap: 0.55rem;
    padding: 0.9rem;
    border-bottom: 1px solid var(--line);
  }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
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
    margin-top: 0.5rem;
  }

  .text {
    display: grid;
    gap: 0.15rem;
    font-size: 0.8rem;
    color: var(--ink-soft);
  }

  .text :is(input, select) {
    font-size: 0.93rem;
    color: var(--ink);
  }

  .check {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    min-height: var(--control);
  }

  .bottom {
    justify-self: start;
  }

  .start-aligned {
    justify-self: start;
  }

  .row {
    display: flex;
    align-items: center;
    border-radius: var(--radius);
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
    font-weight: 800;
    font-stretch: 70%;
    font-size: 1.15rem;
    text-align: right;
  }

  .label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .row.selected .label {
    font-weight: 700;
  }

  .end {
    font-size: 0.87rem;
    font-stretch: 85%;
    font-variant-numeric: tabular-nums;
    color: var(--ink-soft);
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
