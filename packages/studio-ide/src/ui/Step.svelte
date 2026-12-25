<script lang="ts">
  import { tr } from "../i18n/index.js";
  import type { Snippet } from "svelte";
  import { wordParts, type WordPart } from "../model/catalog.js";
  import type { FieldPlace } from "../model/complete.js";
  import { STEP_NAMES, type SheetCtx } from "./sheet-ctx.js";
  import StepEditor, { type StepKind } from "./StepEditor.svelte";

  /** A trigger, condition or action in the sheet, or the button that adds one, with its panel. */
  interface Props {
    ctx: SheetCtx;
    what: StepKind;
    /** Current source; empty for an add button. */
    value?: string;
    /** The source in plain words, if it has any (parts, or a text to find the values in). */
    display?: string | readonly WordPart[] | null;
    title: string;
    help: string;
    topic: string;
    place?: (() => FieldPlace) | undefined;
    onCommit: (src: string) => Promise<string | null>;
    open?: boolean;
    class?: string;
    /** What the button is called, before its source ("Action: set …"). */
    label?: string;
    /** Content of an add button. */
    children?: Snippet;
  }

  let { ctx, what, value = "", display = null, title, help, topic, place, onCommit, open = $bindable(false), class: cls = "", label, children }: Props = $props();
  let button = $state<HTMLButtonElement | undefined>(undefined);
  const parts = $derived(typeof display === "string" ? wordParts(display) : display);
  const name = $derived(label ?? STEP_NAMES[what]);

  $effect(() => {
    if (!open) return;
    ctx.editing = true;
    return () => (ctx.editing = false);
  });

  function close(): void {
    open = false;
    // Back to where the author was, unless they already moved on.
    queueMicrotask(() => {
      if (document.activeElement === document.body || !document.activeElement) button?.focus({ preventScroll: true });
    });
  }
</script>

<span class="step">
  {#if children}
    <button type="button" bind:this={button} class="add {cls}" class:open disabled={ctx.readOnly} aria-haspopup="dialog" aria-expanded={open} onclick={() => (open = !open)}>{@render children()}</button>
  {:else}
    <button
      type="button"
      bind:this={button}
      class="chip {cls}"
      class:words={!!parts?.length}
      class:code={!parts?.length}
      class:open
      disabled={ctx.readOnly}
      aria-label="{name}: {value.split("\n")[0]}"
      aria-haspopup="dialog"
      aria-expanded={open}
      title={ctx.readOnly ? value : tr("{1} · click to change", value.split("\n")[0] ?? "")}
      onclick={() => (open = !open)}
    >{#if parts?.length}{#each parts as p, i (i)}{#if p.value}<b class="val">{p.text}</b>{:else}{p.text}{/if}{/each}{:else}{value}{/if}</button>
  {/if}
  {#if open && !ctx.readOnly}
    <StepEditor {ctx} {what} src={value} {title} {help} {topic} {place} anchor={() => button} {onCommit} onClose={close} />
  {/if}
</span>
