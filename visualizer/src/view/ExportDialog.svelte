<script lang="ts">
  import { Copy, Download, X } from "@lucide/svelte";
  import type { ExportMode } from "../core/lib/codegen";
  import { toClassName } from "../core/lib/codegen/identifiers";
  import { download, useApp } from "./app.svelte";

  let { onclose }: { onclose: () => void } = $props();

  const app = useApp();
  let dialog: HTMLDialogElement;
  let output = $state<HTMLElement>();
  let language = $state<"java" | "kotlin">("java");
  let mode = $state<ExportMode>("class");
  let mirror = $state(false);
  let copied = $state("");

  const result = $derived.by(() => {
    try {
      return { code: app.code(language, mode, mirror), error: null };
    } catch (error) {
      return { code: "", error: (error as Error).message };
    }
  });

  $effect(() => dialog.showModal());

  async function copy() {
    try {
      // The robot serves plain http, where the clipboard API is not available.
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(result.code);
      } else {
        const range = document.createRange();
        range.selectNodeContents(output!);
        getSelection()?.removeAllRanges();
        getSelection()?.addRange(range);
        if (!document.execCommand("copy")) throw new Error("copy refused");
      }
      copied = "Copied";
    } catch {
      copied = "Select the code and press Ctrl+C";
    }
  }

  function save() {
    const extension = language === "java" ? "java" : "kt";
    // A Java file has to be named after its public class.
    const declared = /\bclass\s+(\w+)/.exec(result.code)?.[1];
    const name = declared ?? toClassName(app.fileName, "AutoPath");
    download(`${name}.${extension}`, result.code, "text/plain");
  }
</script>

<dialog bind:this={dialog} {onclose} aria-labelledby="export-title">
  <header>
    <h2 id="export-title">Export code</h2>
    <button class="btn icon quiet" onclick={() => dialog.close()} aria-label="Close">
      <X size={17} aria-hidden="true" />
    </button>
  </header>

  <div class="options">
    <label>
      Language
      <select bind:value={language}>
        <option value="java">Java</option>
        <option value="kotlin">Kotlin</option>
      </select>
    </label>
    <label>
      What to write
      <select bind:value={mode}>
        <option value="class">Path class</option>
        <option value="full">Whole OpMode</option>
        <option value="coordinates">Poses only</option>
      </select>
    </label>
    <label class="check">
      <input type="checkbox" bind:checked={mirror} />
      Mirror for the other alliance
    </label>
  </div>

  {#if result.error}
    <p class="error" role="alert">These paths cannot be exported: {result.error}</p>
  {:else}
    <pre bind:this={output} tabindex="-1"><code>{result.code}</code></pre>
  {/if}

  <footer>
    <span role="status" class="hint">{copied}</span>
    <button class="btn" onclick={save} disabled={!result.code}>
      <Download size={16} aria-hidden="true" /> Download
    </button>
    <button class="btn primary" onclick={copy} disabled={!result.code}>
      <Copy size={16} aria-hidden="true" /> Copy
    </button>
  </footer>
</dialog>

<style>
  dialog {
    width: min(52rem, calc(100vw - 2rem));
    max-height: calc(100dvh - 2rem);
    padding: 0;
    border: 0;
    border-radius: 10px;
    background: var(--panel);
    color: var(--ink);
    box-shadow: 0 18px 50px oklch(0.2 0.08 278 / 0.35);
  }

  dialog[open] {
    display: flex;
    flex-direction: column;
  }

  dialog::backdrop {
    background: oklch(0.2 0.08 278 / 0.55);
  }

  header,
  footer {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.75rem 1rem;
  }

  header {
    justify-content: space-between;
    border-bottom: 1px solid var(--line);
  }

  footer {
    justify-content: flex-end;
    border-top: 1px solid var(--line);
  }

  footer span {
    margin-right: auto;
  }

  .options {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 0.75rem;
    padding: 0.75rem 1rem;
  }

  .options label {
    display: grid;
    gap: 0.15rem;
    font-size: 0.8rem;
    color: var(--ink-soft);
  }

  .options select {
    font-size: 0.93rem;
    color: var(--ink);
  }

  .options .check {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    height: var(--control);
    font-size: 0.93rem;
    color: var(--ink);
  }

  pre {
    flex: 1;
    min-height: 12rem;
    margin: 0 1rem 0.75rem;
    overflow: auto;
    padding: 0.75rem;
    background: var(--ground);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    font-size: 0.82rem;
    line-height: 1.5;
    tab-size: 4;
  }

  .error {
    padding: 0.75rem 1rem;
    color: var(--bad);
  }
</style>
