<script lang="ts">
  /**
   * The small bar on a picked piece (A-53): change its words, say what happens when it is used,
   * or remove it, without going to the Inspector.
   */
  import type { Snippet } from "svelte";
  import type { WidgetView } from "@gembarq/ir-types/edit";
  import { widgetInfo } from "../model/catalog.js";
  import { MAIN_TRIGGER, plainWords, wordsProp, wordsSrc } from "../model/starters.js";
  import Icon from "./Icon.svelte";

  interface Props {
    widget: WidgetView;
    /** The piece already has an event. */
    hasEvent: boolean;
    left: number;
    top: number;
    /** Its size once drawn, so the canvas can find a free spot for it. */
    width?: number;
    height?: number;
    onWords: (prop: string, src: string) => void;
    onEvent: () => void;
    onRemove: () => void;
    /** More controls, before the remove button. */
    children?: Snippet;
  }

  let { widget, hasEvent, left, top, width = $bindable(0), height = $bindable(0), onWords, onEvent, onRemove, children }: Props = $props();

  const prop = $derived(wordsProp(widget.kind));
  const src = $derived(prop ? (widget.props.find((p) => p.name === prop)?.exprSrc ?? "") : "");
  /** Only plain words are edited here; anything worked out from values stays in the Inspector. */
  const plain = $derived(src === "" || plainWords(src) !== null);
  const words = $derived(plainWords(src) ?? "");
  const event = $derived(MAIN_TRIGGER[widget.kind]);
  let draft = $state("");
  $effect.pre(() => {
    draft = words;
  });

  function commit(): void {
    if (!prop || draft === words) return;
    onWords(prop, wordsSrc(draft));
  }
</script>

<div
  class="quick-bar"
  bind:offsetWidth={width}
  bind:offsetHeight={height}
  role="toolbar"
  tabindex="-1"
  aria-label="Change this {widgetInfo(widget.kind).label.toLowerCase()}"
  style:left="{left}px"
  style:top="{top}px"
  onkeydown={(e) => e.stopPropagation()}
>
  {#if prop && plain}
    <input
      data-tour="quick-words"
      aria-label="Words on it"
      title="Type the words, then press Enter"
      placeholder="Type the words…"
      bind:value={draft}
      onblur={commit}
      onkeydown={(e) => {
        if (e.key === "Enter") commit();
        else if (e.key === "Escape") draft = words;
      }}
    />
  {/if}
  {#if event}
    <button class="quick-event" class:has={hasEvent} data-tour="quick-event" title={hasEvent ? "See what happens" : "Say what should happen"} onclick={onEvent}>
      <Icon name="events" size={14} />{event.label}
    </button>
  {/if}
  {@render children?.()}
  <button class="icon-btn small" aria-label="Remove it" title="Remove it (Delete)" onclick={onRemove}><Icon name="trash" size={14} /></button>
</div>
