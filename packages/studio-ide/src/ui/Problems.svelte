<script lang="ts">
  import { message, tr } from "../i18n/index.js";
  import HelpLine from "./HelpLine.svelte";
  import Icon from "./Icon.svelte";
  import type { DiagnosticView } from "@gembarq/ir-types/edit";

  interface Props {
    diagnostics: readonly DiagnosticView[];
    /** Line number (1-based) of an offset. */
    lineOf: (offset: number) => number;
    onReveal: (d: DiagnosticView) => void;
    onFix: (d: DiagnosticView, index: number) => void;
    readOnly: boolean;
    /** Strict checks count as errors (A-36). */
    strict?: boolean;
    onStrict?: (on: boolean) => void;
    /** Opens the explanation of a diagnostic code (A-36). */
    onExplain?: (d: DiagnosticView) => void;
  }

  let { diagnostics, lineOf, onReveal, onFix, readOnly, strict = false, onStrict, onExplain }: Props = $props();
  const errors = $derived(diagnostics.filter((d) => d.severity !== "warning").length);
  const warnings = $derived(diagnostics.length - errors);
</script>

<section class="problems" aria-label={tr("Problems")}>
  <header>
    <span class="count err"><Icon name="error" size={13} /> {errors === 1 ? tr("1 error") : tr("{1} errors", errors)}</span> <span class="count warn"><Icon name="warning" size={13} /> {warnings === 1 ? tr("1 warning") : tr("{1} warnings", warnings)}</span>
    {#if onStrict}
      <label class="strict-toggle" title={tr("Strict checks: unused fields, values overwritten before use, empty events, hidden names and conditions that never change count as errors (they block Publish).")}>
        <input type="checkbox" checked={strict} onchange={(e) => onStrict(e.currentTarget.checked)} /> {tr("Strict checks")}
      </label>
    {/if}
  </header>
  <ul>
    {#each diagnostics as d (d.id)}
      <li class="sev-{d.severity}">
        <button class="diag" onclick={() => onReveal(d)}>
          <span class="sev-icon" aria-hidden="true"><Icon name={d.severity === "warning" ? "warning" : "error"} size={14} /></span>
          <span class="code">{d.code}</span>
          <span class="msg">{message(d.message)}</span>
          <span class="loc">{tr("line {1}", lineOf(d.span.from))}</span>
        </button>
        {#each d.fixits ?? [] as fix, i (i)}
          <button class="btn fix" disabled={readOnly} onclick={() => onFix(d, i)}><Icon name="wrench" size={13} /> {fix}</button>
        {/each}
        {#if onExplain && d.code !== "syntax"}
          <button class="btn fix explain-btn" aria-label={tr("What does {1} mean?", d.code)} title={tr("What does {1} mean?", d.code)} onclick={() => onExplain(d)}><Icon name="info" size={13} /> {tr("Explain")}</button>
        {/if}
        {#if d.help}<p class="diag-help"><HelpLine text={message(d.help)} /></p>{/if}
      </li>
    {:else}
      <li class="none"><Icon name="check" size={14} /> {tr("No problems in this file.")}</li>
    {/each}
  </ul>
</section>
