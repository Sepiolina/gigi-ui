<script lang="ts">
  /**
   * The small bar on a picked piece (A-53): change its words, say what happens when it is used,
   * or remove it, without going to the Inspector.
   */
  import { tr } from "../i18n/index.js";
  import type { Snippet } from "svelte";
  import type { ThemeScheme } from "@gembarq/ir-types";
  import type { WidgetView } from "@gembarq/ir-types/edit";
  import { canHideWidget, widgetInfo } from "../model/catalog.js";
  import { MAIN_TRIGGER, plainWords, wordsProp, wordsSrc } from "../model/starters.js";
  import { TONED_WIDGETS, toneSwatches } from "../model/looks.js";
  import { assetProp } from "../model/assets.js";
  import { propFormat } from "../model/own-look.js";
  import ColorPicker from "./ColorPicker.svelte";
  import IconPicker from "./IconPicker.svelte";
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
    /** Changes how the piece looks: its colour, icon or picture. `title` names the step to undo. */
    onLook: (changes: PropChange[], title: string) => void;
    /** Colours the app uses already (A-70). */
    colors?: readonly string[];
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

  let { widget, hasEvent, left, top, width = $bindable(0), height = $bindable(0), scheme = "dark", onWords, onLook, colors = [], onEvent, onRemove, onProps, cols = null, shown, setupOpen = $bindable(false), children }: Props = $props();

  const prop = $derived(wordsProp(widget.kind));
  const src = $derived(prop ? (widget.props.find((p) => p.name === prop)?.exprSrc ?? "") : "");
  /** Only plain words are edited here; anything worked out from values stays in the Inspector. */
  const plain = $derived(src === "" || plainWords(src) !== null);
  const words = $derived(plainWords(src) ?? "");
  const visibleSrc = $derived(widget.props.find((p) => p.name === "visible")?.exprSrc?.trim() ?? null);
  const canToggleVisible = $derived(canHideWidget(widget.kind) && (visibleSrc === null || visibleSrc === "true" || visibleSrc === "false"));
  const hiddenAtStart = $derived(visibleSrc === "false");
  /** Which kind of file the piece shows, if it shows one (A-56). */
  const asset = $derived(assetProp(widget.kind, "src"));
  const written = (name: string): string | null => widget.props.find((p) => p.name === name)?.exprSrc ?? null;
  /** The picture of a picture button, once it has the setting; `null` for other pieces (A-70). */
  const picture = $derived(assetProp(widget.kind, "picture") ? written("picture") : null);
  /** The icon, unless a picture takes its place or it is worked out from values. */
  const iconSrc = $derived(written("icon"));
  const canIcon = $derived(propFormat(widget.kind, "icon") === "icon" && picture === null && (iconSrc === null || plainWords(iconSrc) !== null));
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
  /** A colour of the author's own, which is used instead of the tone (A-70). */
  const colorSrc = $derived(written("color"));
  const color = $derived(colorSrc === null ? null : plainWords(colorSrc) || null);
  const canColor = $derived(propFormat(widget.kind, "color") === "color" && (colorSrc === null || plainWords(colorSrc) !== null));
  let toneOpen = $state(false);

  function pickTone(src: string | null): void {
    toneOpen = false;
    const changes: PropChange[] = [];
    if (src !== tone) changes.push({ prop: "tone", exprSrc: src });
    if (colorSrc !== null) changes.push({ prop: "color", exprSrc: null });
    if (changes.length) onLook(changes, tr("Change the colour"));
  }

  function pickColor(c: string | null): void {
    toneOpen = false;
    const changes: PropChange[] = [{ prop: "color", exprSrc: c === null ? null : `"${c}"` }];
    // It takes the place of a ready colour. One worked out from values stays for later.
    if (c !== null && toneNow !== undefined) changes.push({ prop: "tone", exprSrc: null });
    onLook(changes, tr("Change the colour"));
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
  {#if picture !== null}<AssetButton short kind="picture" src={picture} onPick={(s) => onLook([{ prop: "picture", exprSrc: s }], tr("Choose a picture"))} />{/if}
  {#if canIcon}
    <IconPicker short value={iconSrc === null ? null : plainWords(iconSrc) || null} onPick={(n) => onLook([{ prop: "icon", exprSrc: n === null ? null : `"${n}"` }], tr("Change the icon"))}>
      {#snippet more(close)}
        {#if assetProp(widget.kind, "picture")}
          <button type="button" class="btn small use-picture" onclick={() => { close(); onLook([{ prop: "picture", exprSrc: '""' }], tr("Use a picture")); }}><Icon name="image" size={14} /> {tr("Use a picture of your own")}</button>
        {/if}
      {/snippet}
    </IconPicker>
  {/if}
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
  {#if canTone && canColor}
    <PopButton label={tr("Colour")} title={tr("Colour")} kind="icon-btn small" panel="tone-panel" bind:open={toneOpen}>
      {#snippet button()}<span class="tone-dot" class:none={!color && !toneNow} style:--swatch={color ?? toneNow?.color} aria-hidden="true"></span>{/snippet}
      <div class="swatches" role="radiogroup" aria-label={tr("Colour")}>
        <button type="button" role="radio" class="swatch none" aria-checked={tone === null && !color} aria-label={tr("Normal colours")} title={tr("Normal colours")} onclick={() => pickTone(null)}>{#if tone === null && !color}<Icon name="check" size={13} />{/if}</button>
        {#each swatches as s (s.src)}
          <button type="button" role="radio" class="swatch" aria-checked={s.src === tone && !color} aria-label={s.label} title={s.label} style:--swatch={s.color} onclick={() => pickTone(s.src)}>{#if s.src === tone && !color}<Icon name="check" size={13} />{/if}</button>
        {/each}
      </div>
      <h4 class="pop-h next">{tr("Your own colour")}</h4>
      <ColorPicker value={color} label={tr("Your own colour")} besideTones used={colors} onPick={pickColor} />
    </PopButton>
  {/if}
  {@render children?.()}
  {#if canToggleVisible}
    <button
      type="button"
      class="icon-btn small"
      aria-label={hiddenAtStart ? tr("Show at start") : tr("Hide at start")}
      title={hiddenAtStart ? tr("Show at start") : tr("Hide at start")}
      aria-pressed={hiddenAtStart}
      onclick={() => onLook([{ prop: "visible", exprSrc: hiddenAtStart ? null : "false" }], hiddenAtStart ? tr("Show at start") : tr("Hide at start"))}
    ><Icon name={hiddenAtStart ? "eye-off" : "eye"} size={14} /></button>
  {/if}
  <button class="icon-btn small" aria-label={tr("Remove it")} title={tr("Remove it (Delete)")} onclick={onRemove}><Icon name="trash" size={14} /></button>
</div>
