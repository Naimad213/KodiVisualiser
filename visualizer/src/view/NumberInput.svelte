<script lang="ts">
  /** A labeled number that applies on Enter or when focus leaves. */
  interface Props {
    label: string;
    /** null shows an empty box, where `optional` allows one. */
    value: number | null;
    onchange: (value: number | null) => void;
    min?: number;
    max?: number;
    optional?: boolean;
    placeholder?: string;
  }
  let {
    label,
    value,
    onchange,
    min = -Infinity,
    max = Infinity,
    optional = false,
    placeholder = "",
  }: Props = $props();

  const shown = $derived(
    value === null
      ? ""
      : value !== 0 && Number.isFinite(value) && Math.abs(value) < 0.001
        ? String(Number(value.toPrecision(4)))
        : String(Math.round(value * 1000) / 1000),
  );

  function commit(input: HTMLInputElement) {
    const text = input.value.trim();
    if (text === shown) return;
    if (text === "" && optional) {
      onchange(null);
      return;
    }
    const number = Number(text);
    if (text === "" || !Number.isFinite(number)) {
      input.value = shown;
      return;
    }
    const next = Math.min(max, Math.max(min, number));
    input.value = String(next);
    if (next !== value) onchange(next);
  }
</script>

<label>
  <span>{label}</span>
  <input
    class="numeric"
    inputmode="decimal"
    value={shown}
    {placeholder}
    onchange={(e) => commit(e.currentTarget)}
    onkeydown={(e) => {
      if (e.key === "Enter") commit(e.currentTarget);
      if (e.key === "Escape") e.currentTarget.value = shown;
    }}
  />
</label>

<style>
  label {
    display: grid;
    gap: 0.15rem;
    min-width: 0;
    font-size: 0.76rem;
    color: var(--ink-soft);
  }

  input {
    width: 100%;
    font-size: 0.93rem;
    color: var(--ink);
  }
</style>
