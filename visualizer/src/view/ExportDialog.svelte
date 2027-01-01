<!--
MOD LOG
- 2027-01-01 | pre-release | pre-release | copied: cleared when an option changes the code.
-->
<script lang="ts">
  import { Copy, Download, X } from "@lucide/svelte";
  import { exportJava } from "../planner/export";
  import { download, useApp } from "./app.svelte";

  let { onclose }: { onclose: () => void } = $props();

  const app = useApp();
  let dialog: HTMLDialogElement;
  let output = $state<HTMLElement>();
  let tuning = $state(true);
  let copied = $state("");

  const code = $derived(exportJava(app.project.doc, tuning));

  $effect(() => dialog.showModal());
  $effect(() => {
    // What was copied is not this code any more.
    void code;
    copied = "";
  });

  async function copy() {
    try {
      // The robot serves plain http, where the clipboard API is not available.
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(code);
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
    // Lines to paste into an OpMode, not a class that compiles on its own.
    download(`${app.fileName.trim() || "auto"}-kodi.txt`, code, "text/plain");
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
    <label class="check">
      <input type="checkbox" bind:checked={tuning} />
      Include the pursuit values
    </label>
    <span class="hint">Java for KodiPursuit. Paste it into your OpMode.</span>
  </div>

  <pre bind:this={output} tabindex="-1"><code>{code}</code></pre>

  <footer>
    <span role="status" class="hint">{copied}</span>
    <button class="btn" onclick={save} >
      <Download size={16} aria-hidden="true" /> Download
    </button>
    <button class="btn primary" onclick={copy} >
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
    box-shadow: 0 18px 50px rgb(28 27 24 / 0.35);
  }

  dialog[open] {
    display: flex;
    flex-direction: column;
  }

  dialog::backdrop {
    background: rgb(43 42 42 / 0.6);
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
    flex-direction: column;
    align-items: flex-start;
    gap: 0.25rem;
    padding: 0.75rem 1rem;
  }

  .options .check {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    height: var(--control);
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
</style>
