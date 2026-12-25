<script lang="ts">
  /**
   * The app's `<app>.mocks.json` as text (RFC-001 §8.5), checked as you type. A mistake says what
   * is wrong in plain words; a press goes to its place (A-73). Scenarios are a design aid; they are
   * never packaged.
   */
  import type { ParsedScenarioFile } from "@gembarq/mock-sim";
  import { tr } from "../i18n/index.js";
  import { mistakeOffset, mistakeWords } from "../model/mistake-words.js";

  interface Props {
    text: string;
    parsed: ParsedScenarioFile;
    /** `false` when the host cannot write next to the source (browser dev mode). */
    canSave: boolean;
    onText: (text: string) => void;
  }

  let { text, parsed, canSave, onText }: Props = $props();
  let area = $state<HTMLTextAreaElement>();
  const FEW = 8;

  function goTo(offset: number): void {
    if (!area) return;
    area.focus();
    const end = text.indexOf("\n", offset);
    area.setSelectionRange(offset, end < 0 ? text.length : end);
    // Browsers do not scroll to a selection by themselves.
    const line = text.slice(0, offset).split("\n").length;
    area.scrollTop = Math.max(0, (line - 4) * (area.scrollHeight / text.split("\n").length));
  }
</script>

<div class="scenario-editor">
  <textarea bind:this={area} aria-label={tr("Scenario file")} spellcheck="false" value={text} aria-invalid={!parsed.ok} oninput={(e) => onText(e.currentTarget.value)}></textarea>
  {#if parsed.ok}
    <p class="hint">{tr("Scenarios: {1}", Object.keys(parsed.file.scenarios).join(", "))}</p>
  {:else}
    <ul class="errors" role="alert">
      {#each parsed.mistakes.slice(0, FEW) as m, i (i)}<li><button type="button" class="link" title={tr("Go to this place")} onclick={() => goTo(mistakeOffset(text, m))}>{mistakeWords(m)}</button></li>{/each}
      {#if parsed.mistakes.length > FEW}<li>{tr("… {1} more", parsed.mistakes.length - FEW)}</li>{/if}
    </ul>
  {/if}
  {#if !canSave}
    <p class="hint">{tr("Browser dev mode keeps scenarios in memory. The desktop app saves them next to the source.")}</p>
  {/if}
</div>
