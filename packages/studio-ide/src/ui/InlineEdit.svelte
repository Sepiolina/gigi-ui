<script lang="ts">
  import { tr } from "../i18n/index.js";
  import { tick } from "svelte";
  import type { SuggestResult } from "../model/complete.js";
  import SuggestInput from "./SuggestInput.svelte";

  interface Props {
    /** Current source text. */
    value: string;
    /** Accessible name of the field. */
    label: string;
    /** Shown when `value` is empty. */
    placeholder?: string;
    readOnly?: boolean;
    /** Starts in edit mode (new rows). */
    editing?: boolean;
    /** CSS class of the display chip. */
    chip?: string;
    /** Saves the text; resolves to an error message or `null`. */
    onCommit: (text: string) => Promise<string | null>;
    /** Called when editing ends without a change (Escape, or blur on an unchanged value). */
    onCancel?: () => void;
    /** Plain-language text shown instead of the source when not editing (A-32). */
    display?: string | null;
    /** Suggestions while typing (A-47). */
    suggest?: (draft: string, at: number) => SuggestResult | null;
  }

  let { value, label, placeholder = "", readOnly = false, editing = $bindable(false), chip = "", onCommit, onCancel, display = null, suggest }: Props = $props();

  let draft = $state("");
  let error = $state<string | null>(null);
  let busy = $state(false);
  let input = $state<HTMLInputElement | undefined>(undefined);

  async function start(): Promise<void> {
    if (readOnly) return;
    draft = value;
    error = null;
    editing = true;
    await tick();
    input?.focus();
    input?.select();
  }

  $effect(() => {
    if (editing && input && document.activeElement !== input && !busy) {
      if (!draft) draft = value;
      input.focus();
    }
  });

  async function commit(): Promise<void> {
    if (busy) return;
    if (draft.trim() === value.trim()) {
      cancel();
      return;
    }
    busy = true;
    error = await onCommit(draft);
    busy = false;
    if (!error) editing = false;
  }

  function cancel(): void {
    editing = false;
    error = null;
    onCancel?.();
  }
</script>

{#if editing}
  <span class="inline-edit">
    <SuggestInput
      bind:el={input}
      bind:value={draft}
      {label}
      invalid={error !== null}
      {placeholder}
      disabled={busy}
      openOnFocus={value === ""}
      {suggest}
      onEnter={() => void commit()}
      onEscape={cancel}
      onBlur={() => {
        if (!error && draft.trim() === value.trim()) cancel();
      }}
    />
    {#if error}<span class="error" role="alert">{error}</span>{/if}
  </span>
{:else}
  <button
    type="button"
    class="chip {chip}"
    class:empty={!value}
    class:words={!!display}
    aria-label={`${label}: ${value || placeholder}`}
    disabled={readOnly && !value}
    onclick={start}
    title={display ? readOnly ? value : tr("{1} · click to edit", value) : readOnly ? value : tr("Click to edit")}
  >
    {display || value || placeholder}
  </button>
{/if}
