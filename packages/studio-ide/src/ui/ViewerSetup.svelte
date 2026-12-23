<script lang="ts">
  /** Height, start view and buttons of a PDF viewer in one place, without typing settings (A-56). */
  import type { WidgetView } from "@gembarq/ir-types/edit";
  import type { PropChange } from "../model/set-props.js";
  import {
    HEIGHT_LIMITS,
    readViewerSetup,
    setViewerFit,
    setViewerHeight,
    setViewerSize,
    setViewerToolbar,
    VIEWER_FITS,
    VIEWER_HEIGHTS,
  } from "../model/viewer-setup.js";

  interface Props {
    widget: WidgetView;
    disabled?: boolean;
    onChange: (changes: PropChange[]) => void;
  }

  let { widget, disabled = false, onChange }: Props = $props();
  const uid = $props.id();
  const now = $derived(readViewerSetup(widget));
  const px = $derived(now.height.kind === "px" ? String(now.height.px) : "");
  const hint = $derived(
    now.height.kind === "px"
      ? `${now.height.px} pixels, the same on every screen.`
      : now.height.kind === "custom"
        ? `Worked out by the app: ${now.height.src}`
        : `${VIEWER_HEIGHTS.find((h) => now.height.kind === "choice" && h.src === now.height.src)?.hint ?? ""}.`,
  );

  function send(changes: PropChange[]): void {
    if (changes.length) onChange(changes);
  }

  function typed(e: Event & { currentTarget: HTMLInputElement }): void {
    const value = e.currentTarget.value.trim();
    if (value !== "") send(setViewerHeight(widget, Number(value)));
    e.currentTarget.value = px;
  }
</script>

<div class="viewer-setup">
  <p class="vs-h" id="{uid}-height">Height</p>
  <div class="vs-heights" role="radiogroup" aria-labelledby="{uid}-height">
    {#each VIEWER_HEIGHTS as h (h.label)}
      {@const on = now.height.kind === "choice" && now.height.src === h.src}
      <button type="button" role="radio" aria-checked={on} title={h.hint} {disabled} onclick={() => send(setViewerSize(widget, h.src))}>
        <span class="vs-screen" class:rest={h.share === null} aria-hidden="true"><i style:height={h.share === null ? undefined : `${h.share * 100}%`}></i></span>
        {h.label}
      </button>
    {/each}
  </div>
  <label class="vs-exact" class:on={now.height.kind === "px"}>
    <span>Or exactly</span>
    <input type="number" min={HEIGHT_LIMITS.min} max={HEIGHT_LIMITS.max} step="10" placeholder="–" value={px} {disabled} onchange={typed} onkeydown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
    <span>pixels</span>
  </label>
  <p class="vs-hint">{hint}</p>

  <p class="vs-h" id="{uid}-fit">A document opens with</p>
  <div class="segmented wide" role="radiogroup" aria-labelledby="{uid}-fit">
    {#each VIEWER_FITS as f (f.label)}
      <button type="button" role="radio" aria-checked={now.fit === f.src} class:active={now.fit === f.src} title={f.hint} {disabled} onclick={() => send(setViewerFit(widget, f.src))}>{f.label}</button>
    {/each}
  </div>

  <label class="vs-check">
    <input type="checkbox" checked={now.toolbar !== false} disabled={disabled || now.toolbar === null} onchange={(e) => send(setViewerToolbar(widget, e.currentTarget.checked))} />
    Show the buttons for pages, zoom and search
  </label>
</div>
