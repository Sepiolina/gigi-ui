<script lang="ts">
  import { quickChoices, testPattern } from "../model/catalog.js";
  import type { PropRow } from "../model/inspector.js";
  import HelpTip from "./HelpTip.svelte";

  interface Props {
    row: PropRow;
    readOnly: boolean;
    /** Sends `set_prop`; resolves to an error message or `null`. */
    onCommit: (name: string, exprSrc: string | null) => Promise<string | null>;
  }

  let { row, readOnly, onCommit }: Props = $props();
  let draft = $state("");
  let error = $state<string | null>(null);
  let busy = $state(false);
  const choices = $derived(quickChoices(row.ty, row.name));
  let sample = $state("");
  const sampleResult = $derived(row.name === "pattern" && sample !== "" ? testPattern(row.exprSrc, sample) : null);

  async function choose(src: string): Promise<void> {
    if (busy || src === (row.exprSrc ?? "")) return;
    draft = src;
    busy = true;
    error = await onCommit(row.name, src === "" ? null : src);
    busy = false;
  }

  $effect.pre(() => {
    draft = row.exprSrc ?? "";
    error = null;
  });

  async function commit(): Promise<void> {
    const value = draft.trim();
    const current = row.exprSrc ?? "";
    if (value === current || busy) return;
    if (value === "" && row.exprSrc === null) return;
    busy = true;
    error = await onCommit(row.name, value === "" ? null : value);
    busy = false;
  }

  function onKey(e: KeyboardEvent): void {
    if (e.key === "Enter") {
      e.preventDefault();
      void commit();
    } else if (e.key === "Escape") {
      draft = row.exprSrc ?? "";
      error = null;
    }
  }
</script>

<div class="prop" class:unset={row.exprSrc === null} class:unknown={row.unknown}>
  <label>
    <span class="name">{row.name}{#if row.required}<span class="req" title="required">*</span>{/if}{#if row.doc}<HelpTip text={row.doc} topic={row.name} />{/if}</span>
    {#if row.ty}<span class="ty">{row.ty}</span>{/if}
    <input
      type="text"
      spellcheck="false"
      aria-label={row.name}
      aria-invalid={error !== null}
      placeholder={row.placeholder ?? ""}
      disabled={readOnly || busy}
      bind:value={draft}
      onkeydown={onKey}
      onblur={() => void commit()}
    />
  </label>
  {#if choices}
    <select
      class="quick"
      aria-label="Choose {row.name}"
      disabled={readOnly || busy}
      value={choices.some((c) => c.src === row.exprSrc) ? row.exprSrc : ""}
      onchange={(e) => void choose(e.currentTarget.value)}
    >
      <option value="">{row.exprSrc !== null && !choices.some((c) => c.src === row.exprSrc) ? "custom" : "default"}</option>
      {#each choices as c (c.src)}<option value={c.src}>{c.label}</option>{/each}
    </select>
  {/if}
  {#if row.exprSrc !== null && !readOnly}
    <button class="remove" title="Remove {row.name}" aria-label="Remove {row.name}" onclick={() => onCommit(row.name, null).then((e) => (error = e))}>×</button>
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#if row.name === "pattern" && row.exprSrc !== null}
    <label class="try">
      <span>Try a value</span>
      <input type="text" spellcheck="false" aria-label="Try a value for pattern" bind:value={sample} />
      {#if sampleResult === true}<span class="try-ok" role="status">✓ matches</span>
      {:else if sampleResult === false}<span class="try-bad" role="status">✗ does not match</span>{/if}
    </label>
  {/if}
</div>
