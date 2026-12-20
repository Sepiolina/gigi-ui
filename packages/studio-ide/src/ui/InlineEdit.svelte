<script lang="ts">
  import { tick } from "svelte";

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
    /** Text a new row starts with (a picked template), and where the cursor goes in it. */
    initial?: string;
    cursor?: number;
    /** Plain-language text shown instead of the source when not editing (A-32). */
    display?: string | null;
  }

  let { value, label, placeholder = "", readOnly = false, editing = $bindable(false), chip = "", onCommit, onCancel, initial, cursor, display = null }: Props = $props();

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
      if (!draft) draft = initial ?? value;
      input.focus();
      if (initial !== undefined) {
        const at = Math.min(cursor ?? draft.length, draft.length);
        const el = input;
        void tick().then(() => el.setSelectionRange(at, at));
      }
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

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === "Enter") {
      e.preventDefault();
      void commit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      cancel();
    }
  }
</script>

{#if editing}
  <span class="inline-edit">
    <input
      bind:this={input}
      bind:value={draft}
      aria-label={label}
      aria-invalid={error ? "true" : undefined}
      {placeholder}
      spellcheck="false"
      disabled={busy}
      onkeydown={onKeydown}
      onblur={() => {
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
    title={display ? `${value}${readOnly ? "" : " · click to edit"}` : readOnly ? value : "Click to edit"}
  >
    {display || value || placeholder}
  </button>
{/if}
