<script lang="ts">
  import { tr } from "../i18n/index.js";
  import { parseScenarioFile, type MockScenarioFile } from "@gembarq/mock-sim";

  /**
   * Scenario editor (RFC-001 §8.5): the app's `<app>.mocks.json` as text, checked as you type.
   * Scenarios are a design aid; they are never packaged.
   */
  interface Props {
    text: string;
    fileName: string;
    /** `false` when the host cannot write next to the source (browser dev mode). */
    canSave: boolean;
    dirty: boolean;
    onText: (text: string) => void;
    onApply: (file: MockScenarioFile) => void;
    onSave: () => Promise<string | null>;
  }

  let { text, fileName, canSave, dirty, onText, onApply, onSave }: Props = $props();
  let saveMessage = $state<string | null>(null);

  const parsed = $derived(parseScenarioFile(text));
  const summary = $derived(
    parsed.ok
      ? Object.entries(parsed.file.scenarios).map(([name, sc]) => Object.keys(sc).length === 1 ? tr("{1} (1 endpoint)", name) : tr("{1} ({2} endpoints)", name, Object.keys(sc).length))
      : [],
  );

  async function save(): Promise<void> {
    const err = await onSave();
    saveMessage = err ?? tr("Saved {1}", fileName);
  }
</script>

<section class="scenario-editor" aria-label={tr("Scenarios")}>
  <header>
    <strong>{fileName}</strong>{#if dirty}<span class="dirty" title={tr("Not saved")}>●</span>{/if}
    <span class="spacer"></span>
    <button disabled={!parsed.ok} onclick={() => parsed.ok && onApply(parsed.file)}>{tr("Apply to preview")}</button>
    <button disabled={!parsed.ok || !canSave || !dirty} onclick={save} title={canSave ? "" : tr("Saving next to the source needs the desktop app")}>{tr("Save")}</button>
  </header>
  <textarea
    aria-label={tr("Scenario file")}
    spellcheck="false"
    value={text}
    aria-invalid={!parsed.ok}
    oninput={(e) => {
      saveMessage = null;
      onText(e.currentTarget.value);
    }}
  ></textarea>
  {#if parsed.ok}
    <p class="hint">{tr("Scenarios: {1}", summary.join(", "))}</p>
  {:else}
    <ul class="errors" role="alert">
      {#each parsed.errors.slice(0, 8) as e, i (i)}<li>{e}</li>{/each}
      {#if parsed.errors.length > 8}<li>{tr("… {1} more", parsed.errors.length - 8)}</li>{/if}
    </ul>
  {/if}
  {#if !canSave}
    <p class="hint">{tr("Browser dev mode keeps scenarios in memory. The desktop app saves them next to the source.")}</p>
  {/if}
  {#if saveMessage}<p class="hint" role="status">{saveMessage}</p>{/if}
</section>
