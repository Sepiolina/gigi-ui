<script lang="ts">
  /**
   * Width on each group of screens, height, and for a PDF viewer how a document opens (A-56, A-58):
   * everything about the size of a piece in one place, without typing settings.
   */
  import { tr } from "../i18n/index.js";
  import type { WidgetView } from "@gembarq/ir-types/edit";
  import { parseSpan, type SpanValue } from "../model/canvas.js";
  import type { PropChange } from "../model/set-props.js";
  import {
    heightChoices,
    heightLimits,
    readHeight,
    SCREEN_GROUPS,
    setHeight,
    setHeightChoice,
    setSpanFor,
    TALL_PIECES,
    widthChoices,
    type ScreenGroup,
  } from "../model/size-setup.js";
  import { readViewerSetup, setViewerFit, setViewerToolbar, VIEWER_FITS } from "../model/viewer-setup.js";

  interface Props {
    widget: WidgetView;
    /** Columns of the grid it stands in; `null` when it does not stand in one. */
    cols?: number | null | undefined;
    /** The group of the screen shown next to it, which is marked. */
    shown?: ScreenGroup["key"] | null | undefined;
    disabled?: boolean | undefined;
    onChange: (changes: PropChange[]) => void;
  }

  let { widget, cols = null, shown = null, disabled = false, onChange }: Props = $props();
  const uid = $props.id();
  const spanSrc = $derived(widget.props.find((p) => p.name === "span")?.exprSrc ?? null);
  /** `null` when the width is worked out from values. */
  const span = $derived<SpanValue | null>(parseSpan(spanSrc));
  const widths = $derived(widthChoices(cols ?? 12));
  const height = $derived(readHeight(widget));
  const heights = $derived(heightChoices(widget.kind));
  const limits = $derived(heightLimits(widget.kind));
  const px = $derived(height.kind === "px" ? String(height.px) : "");
  const viewer = $derived(readViewerSetup(widget));
  const hint = $derived(
    height.kind === "px"
      ? tr("{1} pixels on a 1366 × 768 screen, a little more on larger ones.", height.px)
      : height.kind === "custom"
        ? tr("Worked out by the app: {1}", height.src)
        : tr("{1}.", heights.find((h) => h.id === height.id)?.hint ?? ""),
  );

  function colsAt(group: ScreenGroup["key"]): number {
    const s = span ?? {};
    const sm = s.sm ?? cols ?? 12;
    return group === "sm" ? sm : group === "md" ? (s.md ?? sm) : (s.lg ?? s.md ?? sm);
  }

  function send(changes: PropChange[]): void {
    if (changes.length) onChange(changes);
  }

  function setWidth(group: ScreenGroup["key"], n: number): void {
    if (!span || colsAt(group) === n) return;
    // Without a width it takes the whole of any grid, also of one that has not twelve columns.
    send([{ prop: "span", exprSrc: setSpanFor({ sm: cols ?? 12, ...span }, group, n) }]);
  }

  function typed(e: Event & { currentTarget: HTMLInputElement }): void {
    const value = e.currentTarget.value.trim();
    if (value !== "") send(setHeight(widget, Number(value)));
    e.currentTarget.value = px;
  }
</script>

<div class="size-setup">
  {#if cols !== null}
    <p class="vs-h">{tr("Width on each screen")}</p>
    {#if span}
      <div class="vs-widths">
        {#each SCREEN_GROUPS as g (g.key)}
          {@const now = colsAt(g.key)}
          <span class="vs-group" class:shown={shown === g.key} id="{uid}-{g.key}" title={g.hint}>{g.label}</span>
          <div class="segmented wide" role="radiogroup" aria-label={tr("Width on {1} screens", g.label.toLowerCase())}>
            {#each widths as c (c.cols)}
              <button type="button" role="radio" aria-checked={now === c.cols} aria-label={c.name} class:active={now === c.cols} title={tr("{1} on {2} screens. {3}", c.name, g.label.toLowerCase(), g.hint)} {disabled} onclick={() => setWidth(g.key, c.cols)}>{c.label}</button>
            {/each}
          </div>
        {/each}
      </div>
      <p class="vs-hint">{shown ? tr("The canvas shows a {1} screen now.", SCREEN_GROUPS.find((g) => g.key === shown)!.label.toLowerCase()) : tr("Small is narrower than 1024, large is 1280 and wider.")}</p>
    {:else}
      <p class="vs-hint">{tr("Worked out by the app: {1}", spanSrc ?? "")}</p>
    {/if}
  {/if}

  {#if TALL_PIECES.has(widget.kind)}
    <p class="vs-h" id="{uid}-height">{tr("Height")}</p>
    <div class="vs-heights" style:--n={heights.length} role="radiogroup" aria-labelledby="{uid}-height">
      {#each heights as h (h.id)}
        {@const on = height.kind === "choice" && height.id === h.id}
        <button type="button" role="radio" aria-checked={on} title={h.hint} {disabled} onclick={() => send(setHeightChoice(widget, h.id))}>
          <span class="vs-screen" class:rest={h.id === "fill"} class:own={h.id === "own"} aria-hidden="true"><i style:height={h.share === null ? undefined : `${h.share * 100}%`}></i></span>
          {h.label}
        </button>
      {/each}
    </div>
    <label class="vs-exact" class:on={height.kind === "px"}>
      <span>{tr("Or exactly")}</span>
      <input type="number" min={limits.min} max={limits.max} step="10" placeholder="–" value={px} {disabled} onchange={typed} onkeydown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
      <span>{tr("pixels")}</span>
    </label>
    <p class="vs-hint">{hint}</p>
  {/if}

  {#if widget.kind === "PdfView"}
    <p class="vs-h" id="{uid}-fit">{tr("A document opens with")}</p>
    <div class="segmented wide" role="radiogroup" aria-labelledby="{uid}-fit">
      {#each VIEWER_FITS as f (f.label)}
        <button type="button" role="radio" aria-checked={viewer.fit === f.src} class:active={viewer.fit === f.src} title={f.hint} {disabled} onclick={() => send(setViewerFit(widget, f.src))}>{f.label}</button>
      {/each}
    </div>

    <label class="vs-check">
      <input type="checkbox" checked={viewer.toolbar !== false} disabled={disabled || viewer.toolbar === null} onchange={(e) => send(setViewerToolbar(widget, e.currentTarget.checked))} />
      {tr("Show the buttons for pages, zoom and search")}
    </label>
  {/if}
</div>
