<script lang="ts">
  /**
   * The small bar on a picked piece (A-53): change its words, say what happens when it is used,
   * or remove it, without going to the Inspector.
   */
  import { tr } from "../i18n/index.js";
  import type { Snippet } from "svelte";
  import type { ThemeScheme } from "@gembarq/ir-types";
  import type { WidgetView } from "@gembarq/ir-types/edit";
  import { widgetInfo } from "../model/catalog.js";
  import { MAIN_TRIGGER, plainWords, wordsProp, wordsSrc } from "../model/starters.js";
  import { TONED_WIDGETS, toneSwatches } from "../model/looks.js";
  import { assetProp } from "../model/assets.js";
  import AssetButton from "./AssetButton.svelte";
  import type { PropChange } from "../model/set-props.js";
  import SizeSetup from "./SizeSetup.svelte";
  import { TALL_PIECES, type ScreenGroup } from "../model/size-setup.js";
  import Icon from "./Icon.svelte";
  import PopButton from "./PopButton.svelte";

  interface Props {
    widget: WidgetView;
    /** The piece already has an event. */
    hasEvent: boolean;
    left: number;
    top: number;
    /** Its size once drawn, so the canvas can find a free spot for it. */
    width?: number;
    height?: number;
    /** The app's look is dark or light, so the colours show as they will be. */
    scheme?: ThemeScheme;
    onWords: (prop: string, src: string) => void;
    /** Sets the colour (`Tone.Teal`), or removes it. */
    onTone: (src: string | null) => void;
    onEvent: () => void;
    onRemove: () => void;
    /** Changes several settings at once (its size on each screen, A-58). */
    onProps?: (changes: PropChange[]) => void;
    /** Columns of the grid it stands in; `null` when it does not stand in one. */
    cols?: number | null;
    /** The group of the screen the canvas shows. */
    shown?: ScreenGroup["key"];
    /** The panel for that is open: the canvas keeps the bar where it is meanwhile. */
    setupOpen?: boolean;
    /** More controls, before the remove button. */
    children?: Snippet;
  }

  let { widget, hasEvent, left, top, width = $bindable(0), height = $bindable(0), scheme = "dark", onWords, onTone, onEvent, onRemove, onProps, cols = null, shown, setupOpen = $bindable(false), children }: Props = $props();

  const prop = $derived(wordsProp(widget.kind));
  const src = $derived(prop ? (widget.props.find((p) => p.name === prop)?.exprSrc ?? "") : "");
  /** Only plain words are edited here; anything worked out from values stays in the Inspector. */
  const plain = $derived(src === "" || plainWords(src) !== null);
  const words = $derived(plainWords(src) ?? "");
  /** Which kind of file the piece shows, if it shows one (A-56). */
  const asset = $derived(assetProp(widget.kind, "src"));
  const event = $derived(MAIN_TRIGGER[widget.kind]);
  let draft = $state("");
  $effect.pre(() => {
    draft = words;
  });

  const tone = $derived(widget.props.find((p) => p.name === "tone")?.exprSrc ?? null);
  const swatches = $derived(toneSwatches(scheme));
  const toneNow = $derived(swatches.find((s) => s.src === tone));
  /** A colour worked out from values stays in the Inspector. */
  const canTone = $derived(TONED_WIDGETS.has(widget.kind) && (tone === null || toneNow !== undefined));
  let toneOpen = $state(false);

  function pickTone(src: string | null): void {
    toneOpen = false;
    if (src !== tone) onTone(src);
  }

  /** What the words belong to. The bar may close while typing, and then its own values are gone. */
  let target: { prop: string | null; words: string | null; onWords: Props["onWords"] } | null = null;
  $effect.pre(() => {
    target = { prop, words, onWords };
  });

  function commit(): void {
    if (!target?.prop || draft === target.words) return;
    target.onWords(target.prop, wordsSrc(draft));
  }
</script>

<div
  class="quick-bar"
  bind:offsetWidth={width}
  bind:offsetHeight={height}
  role="toolbar"
  tabindex="-1"
  aria-label={tr("Change this {1}", widgetInfo(widget.kind).label.toLowerCase())}
  style:left="{left}px"
  style:top="{top}px"
  onkeydown={(e) => e.stopPropagation()}
>
  {#if prop && plain}
    <input
      data-tour="quick-words"
      aria-label={tr("Words on it")}
      title={tr("Type the words, then press Enter")}
      placeholder={tr("Type the words…")}
      bind:value={draft}
      onblur={commit}
      onkeydown={(e) => {
        if (e.key === "Enter") commit();
        else if (e.key === "Escape") draft = words;
      }}
    />
  {/if}
  {#if asset}<AssetButton short kind={asset} src={widget.props.find((p) => p.name === "src")?.exprSrc ?? null} onPick={(s) => onWords("src", s)} />{/if}
  {#if onProps && (cols !== null || TALL_PIECES.has(widget.kind))}
    {@const name = widget.kind === "PdfView" ? tr("Size and view") : tr("Size")}
    <PopButton label={name} title={widget.kind === "PdfView" ? tr("How large it is on each screen and how a document opens") : tr("How large it is on small and large screens")} kind="btn quick-setup" panel="setup-panel" bind:open={setupOpen}>
      {#snippet button()}<Icon name="sliders" size={14} />{name}{/snippet}
      <SizeSetup {widget} {cols} {shown} onChange={onProps} />
    </PopButton>
  {/if}
  {#if event}
    <button class="quick-event" class:has={hasEvent} data-tour="quick-event" title={hasEvent ? tr("See what happens") : tr("Say what should happen")} onclick={onEvent}>
      <Icon name="events" size={14} />{event.label}
    </button>
  {/if}
  {#if canTone}
    <PopButton label={tr("Colour")} title={tr("Colour")} kind="icon-btn small" panel="tone-panel" bind:open={toneOpen}>
      {#snippet button()}<span class="tone-dot" class:none={!toneNow} style:--swatch={toneNow?.color} aria-hidden="true"></span>{/snippet}
      <div class="swatches" role="radiogroup" aria-label={tr("Colour")}>
        <button type="button" role="radio" class="swatch none" aria-checked={tone === null} aria-label={tr("Normal colours")} title={tr("Normal colours")} onclick={() => pickTone(null)}>{#if tone === null}<Icon name="check" size={13} />{/if}</button>
        {#each swatches as s (s.src)}
          <button type="button" role="radio" class="swatch" aria-checked={s.src === tone} aria-label={s.label} title={s.label} style:--swatch={s.color} onclick={() => pickTone(s.src)}>{#if s.src === tone}<Icon name="check" size={13} />{/if}</button>
        {/each}
      </div>
    </PopButton>
  {/if}
  {@render children?.()}
  <button class="icon-btn small" aria-label={tr("Remove it")} title={tr("Remove it (Delete)")} onclick={onRemove}><Icon name="trash" size={14} /></button>
</div>
