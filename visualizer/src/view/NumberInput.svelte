<script lang="ts">
  /** A labelled number that applies on Enter or when focus leaves. */
  interface Props {
    label: string;
    value: number;
    onchange: (value: number) => void;
    min?: number;
    max?: number;
    disabled?: boolean;
  }
  let { label, value, onchange, min = -Infinity, max = Infinity, disabled = false }: Props = $props();

  const shown = $derived(String(Math.round(value * 1000) / 1000));

  function commit(input: HTMLInputElement) {
    const text = input.value.trim();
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
    {disabled}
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
    font-size: 0.8rem;
    color: var(--ink-soft);
  }

  input {
    width: 100%;
    font-size: 0.93rem;
    color: var(--ink);
  }
</style>
