<script lang="ts">
  import Icon from "./Icon.svelte";
  import type { DiagnosticView } from "@gembarq/ir-types/edit";

  interface Props {
    diagnostics: readonly DiagnosticView[];
    /** Line number (1-based) of an offset. */
    lineOf: (offset: number) => number;
    onReveal: (d: DiagnosticView) => void;
    onFix: (d: DiagnosticView, index: number) => void;
    readOnly: boolean;
  }

  let { diagnostics, lineOf, onReveal, onFix, readOnly }: Props = $props();
  const errors = $derived(diagnostics.filter((d) => d.severity !== "warning").length);
  const warnings = $derived(diagnostics.length - errors);
</script>

<section class="problems" aria-label="Problems">
  <header>
    <span class="count err"><Icon name="error" size={13} /> {errors} errors</span> <span class="count warn"><Icon name="warning" size={13} /> {warnings} warnings</span>
  </header>
  <ul>
    {#each diagnostics as d (d.id)}
      <li class="sev-{d.severity}">
        <button class="diag" onclick={() => onReveal(d)}>
          <span class="sev-icon" aria-hidden="true"><Icon name={d.severity === "warning" ? "warning" : "error"} size={14} /></span>
          <span class="code">{d.code}</span>
          <span class="msg">{d.message}</span>
          <span class="loc">line {lineOf(d.span.from)}</span>
        </button>
        {#each d.fixits ?? [] as fix, i (i)}
          <button class="btn fix" disabled={readOnly} onclick={() => onFix(d, i)}><Icon name="sparkle" size={13} /> {fix}</button>
        {/each}
      </li>
    {:else}
      <li class="none"><Icon name="check" size={14} /> No problems in this file.</li>
    {/each}
  </ul>
</section>
