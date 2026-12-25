<script lang="ts">
  /** What is wrong in the made-up servers and their data, each with its place and a fix (A-73). */
  import { tr } from "../i18n/index.js";
  import type { Finding } from "../model/server-checks.js";
  import Icon from "./Icon.svelte";
  import { fold } from "./motion.js";

  interface Props {
    findings: readonly Finding[];
    onShow: (f: Finding) => void;
    onFix: (f: Finding) => void;
  }

  let { findings, onShow, onFix }: Props = $props();
  const FEW = 2;
  let all = $state(false);
  const wrong = $derived(findings.filter((f) => f.level === "wrong"));
  const listed = $derived(all ? findings : wrong.slice(0, FEW));
  const rest = $derived(findings.length - listed.length);
</script>

{#if findings.length > 0}
  <section class="findings" class:hints={wrong.length === 0} aria-label={tr("Worth a look")}>
    <div class="findings-head">
      <Icon name={wrong.length > 0 ? "warning" : "info"} size={15} />
      <strong>{wrong.length === 1 ? tr("1 thing does not fit the app") : wrong.length > 1 ? tr("{1} things do not fit the app", wrong.length) : findings.length === 1 ? tr("1 hint") : tr("{1} hints", findings.length)}</strong>
      <span class="spacer"></span>
      {#if rest > 0 || all}<button type="button" class="link" aria-expanded={all} onclick={() => (all = !all)}>{all ? tr("Show less") : tr("Show all {1}", findings.length)}</button>{/if}
    </div>
    {#if listed.length > 0}
      <ul transition:fold>
        {#each listed as f, i (`${f.where}/${f.text}/${i}`)}
          <li class={f.level}>
            <button type="button" class="finding-where" title={tr("Show it")} onclick={() => onShow(f)}>{f.where}</button>
            <span>{f.text}</span>
            {#if f.fix}<button type="button" class="btn small" onclick={() => onFix(f)}>{f.fix.label}</button>{/if}
          </li>
        {/each}
      </ul>
    {/if}
  </section>
{/if}
