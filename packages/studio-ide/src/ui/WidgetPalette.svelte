<script module lang="ts">
  import { studioLanguage, tr } from "../i18n/index.js";
  import type { PaletteItem } from "../model/canvas.js";

  /** What the Layout Canvas lends the widget list while it is showing (A-39). */
  export interface PaletteHandlers {
    /** The canvas edits only while it shows the current text. */
    readonly live: boolean;
    /** Click or Enter: add after the selection. */
    readonly add: (item: PaletteItem) => void;
    /** Pointer down: start dragging onto the screen. */
    readonly start: (e: PointerEvent, item: PaletteItem) => void;
  }
</script>

<script lang="ts">
  import { palette } from "../model/canvas.js";
  import { WIDGET_GROUPS, matchesWidget, widgetInfo } from "../model/catalog.js";
  import Icon from "./Icon.svelte";

  /**
   * The widget list (A-39): in the left column on Layout, in place of the outline, so the
   * canvas keeps the width. Click adds after the selection; dragging drops onto the screen.
   */
  interface Props {
    handlers: PaletteHandlers | null;
  }

  let { handlers }: Props = $props();
  let query = $state("");
  const items = palette();
  const live = $derived(handlers?.live ?? false);

  const groups = $derived(
    WIDGET_GROUPS.map((g) => ({
      ...g,
      items: items
        .filter((it) => widgetInfo(it.kind).group === g.id && (it.label ? `${it.label} ${it.blurb ?? ""}`.toLowerCase().includes(query.trim().toLowerCase()) : matchesWidget(it.kind, query)))
        .sort((a, b) => Number(!!widgetInfo(b.kind).common) - Number(!!widgetInfo(a.kind).common)),
    })).filter((g) => g.items.length > 0),
  );
</script>

<nav class="palette" aria-label={tr("Widgets")}>
  <div class="palette-head">
    <div class="search-field">
      <span class="search-icon" aria-hidden="true"><Icon name="search" size={14} /></span>
      <input class="palette-search" type="search" placeholder={tr("Find a widget…")} aria-label={tr("Find a widget")} bind:value={query} />
    </div>
    <p class="palette-hint muted">{live ? tr("Click to add after the selection, or drag onto the screen.") : tr("Fix the errors in Problems to add widgets.")}</p>
  </div>
  <div class="palette-list">
    {#each groups as g (g.id)}
      <h4 class="palette-group">{g.label}</h4>
      {#each g.items as item (item.id)}
        {@const base = widgetInfo(item.kind)}
        {@const info = { ...base, label: item.label ?? base.label, blurb: item.blurb ?? base.blurb, icon: item.icon ?? base.icon, common: item.label ? true : base.common }}
        <button
          class="palette-item"
          class:container={item.container}
          class:common={info.common}
          disabled={!live}
          aria-label={item.label ?? (studioLanguage() === "en" ? item.kind : info.label)}
          title={tr("{1}: {2}. Click to add, or drag onto the screen.", info.label, info.blurb)}
          onpointerdown={(e) => handlers?.start(e, item)}
          onclick={(e) => {
            if (e.detail === 0) handlers?.add(item);
          }}
        >
          <span class="pi-icon" aria-hidden="true">{info.icon}</span>
          <span class="pi-text"><span class="pi-label">{info.label}</span><span class="pi-blurb">{info.blurb}</span></span>
        </button>
      {/each}
    {:else}
      <p class="muted palette-hint">{tr("No widget matches “{1}”.", query)}</p>
    {/each}
  </div>
</nav>
