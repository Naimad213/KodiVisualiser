<script lang="ts">
  import { thin } from "../tuning/series";

  export interface Line {
    name: string;
    values: readonly number[];
    /** How it is drawn, so the lines differ by more than color. */
    look: "faint" | "main" | "dashed" | "dotted";
  }

  interface Props {
    /** Seconds, one for each value. */
    t: readonly number[];
    lines: Line[];
    /** What the chart says in words, for people who cannot see it. */
    summary: string;
    unit?: string;
  }
  let { t, lines, summary, unit = "mm/s" }: Props = $props();

  const W = 320;
  const H = 150;
  const LEFT = 38;
  const RIGHT = 8;
  const TOP = 8;
  const BOTTOM = 22;
  const MAX_POINTS = 320;

  const end = $derived(t.length ? t[t.length - 1] : 1);
  const top = $derived.by(() => {
    let best = 1;
    for (const line of lines) for (const v of line.values) if (Number.isFinite(v) && v > best) best = v;
    const step = 10 ** Math.floor(Math.log10(best));
    return Math.ceil(best / step) * step;
  });

  const x = (seconds: number) => LEFT + (seconds / (end || 1)) * (W - LEFT - RIGHT);
  const y = (value: number) => TOP + (1 - value / top) * (H - TOP - BOTTOM);

  const picked = $derived(thin(t.length, MAX_POINTS));
  const paths = $derived(
    lines.map((line) => {
      let d = "";
      let pen = "M";
      for (const i of picked) {
        const v = line.values[i];
        if (!Number.isFinite(v)) {
          pen = "M";
          continue;
        }
        d += `${pen}${x(t[i]).toFixed(1)} ${y(v).toFixed(1)} `;
        pen = "L";
      }
      return d;
    }),
  );
  const yTicks = $derived([0, top / 2, top]);
  const xTicks = $derived([0, end / 2, end]);
</script>

<figure>
  <svg viewBox="0 0 {W} {H}" role="img" aria-label={summary}>
    {#each yTicks as tick (tick)}
      <line class="grid" x1={LEFT} x2={W - RIGHT} y1={y(tick)} y2={y(tick)} />
      <text class="tick" x={LEFT - 4} y={y(tick)} text-anchor="end" dominant-baseline="central">{tick.toFixed(0)}</text>
    {/each}
    {#each xTicks as tick, index (index)}
      <text class="tick" x={x(tick)} y={H - 6} text-anchor={index === 0 ? "start" : index === 2 ? "end" : "middle"}>{tick.toFixed(1)} s</text>
    {/each}
    {#each lines as line, index (line.name)}
      <path class={line.look} d={paths[index]} />
    {/each}
  </svg>
  <figcaption>
    <span class="unit">{unit}</span>
    <ul>
      {#each lines as line (line.name)}
        <li><i class={line.look}></i>{line.name}</li>
      {/each}
    </ul>
  </figcaption>
</figure>

<style>
  figure {
    display: grid;
    gap: 0.3rem;
  }

  svg {
    width: 100%;
    height: auto;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--panel);
  }

  .grid {
    stroke: var(--line);
    stroke-width: 1;
  }

  .tick {
    fill: var(--ink-soft);
    font-size: 9px;
    font-variant-numeric: tabular-nums;
  }

  path {
    fill: none;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  path.faint {
    stroke: var(--line-strong);
    stroke-width: 1;
  }

  path.main {
    stroke: var(--magenta-deep);
    stroke-width: 2.4;
  }

  path.dashed {
    stroke: var(--live-ink);
    stroke-width: 2;
    stroke-dasharray: 6 4;
  }

  path.dotted {
    stroke: var(--ink);
    stroke-width: 1.6;
    stroke-dasharray: 1.5 3.5;
  }

  figcaption {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem 0.9rem;
    font-size: 0.82rem;
    color: var(--ink-soft);
  }

  .unit {
    font-variant-numeric: tabular-nums;
  }

  ul {
    display: flex;
    flex-wrap: wrap;
    gap: 0.2rem 0.8rem;
  }

  li {
    display: flex;
    align-items: center;
    gap: 0.35rem;
  }

  i {
    width: 1.4rem;
    border-top: 2px solid;
  }

  i.faint {
    border-color: var(--line-strong);
  }

  i.main {
    border-color: var(--magenta-deep);
    border-top-width: 3px;
  }

  i.dashed {
    border-color: var(--live-ink);
    border-top-style: dashed;
  }

  i.dotted {
    border-color: var(--ink);
    border-top-style: dotted;
  }
</style>
