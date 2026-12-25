<script lang="ts">
  import { tr } from "../i18n/index.js";

  /** A diagnostic's help line (A-36); `code` spans in backticks render as code. */
  let { text, plain = false }: { text: string; plain?: boolean } = $props();
  const parts = $derived(text.split("`"));
</script>

<span class="help-line">{#if !plain}<b>{tr("Fix:")}</b>{" "}{/if}{#each parts as p, i (i)}{#if i % 2 === 1}<code>{p}</code>{:else}{p}{/if}{/each}</span>
