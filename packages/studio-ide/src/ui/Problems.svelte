<script lang="ts">
  import type { DiagnosticView } from "@gigiui/ir-types/edit";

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
    Problems <span class="count err">{errors} errors</span> <span class="count warn">{warnings} warnings</span>
  </header>
  <ul>
    {#each diagnostics as d (d.id)}
      <li class="sev-{d.severity}">
        <button class="diag" onclick={() => onReveal(d)}>
          <span class="code">{d.code}</span>
          <span class="msg">{d.message}</span>
          <span class="loc">line {lineOf(d.span.from)}</span>
        </button>
        {#each d.fixits ?? [] as fix, i (i)}
          <button class="fix" disabled={readOnly} onclick={() => onFix(d, i)}>💡 {fix}</button>
        {/each}
      </li>
    {:else}
      <li class="none">No problems in this file.</li>
    {/each}
  </ul>
</section>
