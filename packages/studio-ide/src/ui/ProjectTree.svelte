<script lang="ts">
  import { tr } from "../i18n/index.js";
  import { addLabel, type AddTarget, type OutlineItem } from "../model/outline.js";
  import { countLabel, type ProblemCount } from "../model/problems.js";
  import { widgetInfo } from "../model/catalog.js";
  import Icon, { type IconName } from "./Icon.svelte";
  import { fold } from "./motion.js";

  interface Props {
    items: readonly OutlineItem[];
    selected: string | null;
    /** Keys of collapsed rows (stations and groups start expanded). */
    collapsed: Set<string>;
    onSelect: (item: OutlineItem) => void;
    onToggle: (key: string) => void;
    /** The button next to the filter: folds every group. */
    onCollapseAll?: () => void;
    /** Problem counts per station name (A-33). */
    counts?: ReadonlyMap<string, ProblemCount>;
    /** A heading's + button (A-39): the Inspector shows the add form. */
    onAdd?: (target: AddTarget) => void;
    /** Things the app has none of yet, offered below the tree (A-53). */
    more?: readonly AddTarget[];
    /** A right-click on a row (A-67). */
    onMenu?: ((e: MouseEvent, item: OutlineItem) => void) | undefined;
  }

  let { items, selected, collapsed, onSelect, onToggle, onCollapseAll, counts, onAdd, more = [], onMenu }: Props = $props();
  let query = $state("");

  /** Rows whose label (or a descendant's) matches the filter; ancestors stay for context. */
  function filterItems(list: readonly OutlineItem[], q: string): OutlineItem[] {
    const out: OutlineItem[] = [];
    for (const item of list) {
      const children = filterItems(item.children, q);
      const hit = item.kind !== "group" && `${item.label} ${item.detail ?? ""} ${item.hint ?? ""}`.toLowerCase().includes(q);
      if (hit) out.push(item);
      else if (children.length) out.push({ ...item, children });
    }
    return out;
  }

  const q = $derived(query.trim().toLowerCase());
  const shown = $derived(q ? filterItems(items, q) : items);

  const SHORT: Record<AddTarget["what"], string> = $derived({ field: tr("Value"), server: tr("Server"), behavior: tr("Device or timer") });

  const KIND_ICON: Record<string, IconName> = {
    app: "app",
    station: "station",
    config: "sliders",
    global: "field",
    local: "field",
    enum: "type",
    type: "type",
    api: "api",
    request: "arrow-right",
    behavior: "behavior",
    event: "events",
  };
</script>

{#snippet rows(list: readonly OutlineItem[], depth: number)}
  {#each list as item (item.key)}
    {@const open = q !== "" || !collapsed.has(item.key)}
    <li role="treeitem" aria-selected={item.path !== undefined && item.path === selected} aria-expanded={item.children.length ? open : undefined}>
      <div
        class="row kind-{item.kind}"
        class:selected={item.path !== undefined && item.path === selected}
        style:--depth={depth}
        data-path={item.path}
        role="presentation"
        oncontextmenu={(e) => onMenu?.(e, item)}
      >
        {#if item.children.length}
          <button class="twisty" class:open aria-label={open ? tr("Collapse") : tr("Expand")} onclick={() => onToggle(item.key)}><Icon name="chevron-right" size={14} /></button>
        {:else}
          <span class="twisty"></span>
        {/if}
        {#if item.path !== undefined}
          <button class="label" onclick={() => onSelect(item)} title={item.hint ? `${item.label} (${item.hint})` : item.label}>
            {#if item.kind === "widget"}
              <span class="tree-icon glyph" aria-hidden="true">{widgetInfo(item.widget ?? "").icon}</span>
            {:else}
              <span class="tree-icon" aria-hidden="true"><Icon name={KIND_ICON[item.kind] ?? "widget"} size={14} /></span>
            {/if}
            <span class="text">{item.label}</span>
            {#if item.detail}<span class="detail">{item.detail}</span>{/if}
            {#if item.kind === "station" && counts?.get(item.label)}
              {@const c = counts.get(item.label)!}
              <span class="tree-badge" class:warn={c.errors === 0} role="img" aria-label={countLabel(c)} title={countLabel(c)}>{c.errors || c.warnings}</span>
            {/if}
          </button>
        {:else}
          <span class="label heading">{item.label}<span class="count">{item.children.length}</span></span>
          {#if item.add && onAdd}
            {@const target = item.add}
            <button class="icon-btn small tree-add" aria-label={addLabel(target)} title={addLabel(target)} onclick={() => onAdd(target)}><Icon name="plus" size={13} /></button>
          {/if}
        {/if}
      </div>
      {#if item.children.length && open}
        <ul role="group" transition:fold>{@render rows(item.children, depth + 1)}</ul>
      {/if}
    </li>
  {/each}
{/snippet}

<nav class="project-tree" aria-label={tr("Project")}>
  <div class="tree-filter">
    <span class="search-icon" aria-hidden="true"><Icon name="search" size={14} /></span>
    <input type="search" placeholder={tr("Filter outline…")} aria-label={tr("Filter outline")} bind:value={query} spellcheck="false" />
    {#if onCollapseAll}
      <button class="icon-btn small" aria-label={tr("Collapse all")} title={tr("Collapse all")} disabled={q !== ""} onclick={onCollapseAll}><Icon name="collapse" size={14} /></button>
    {/if}
  </div>
  <ul role="tree">{@render rows(shown, 0)}</ul>
  {#if !q && more.length && onAdd}
    <div class="tree-more" role="group" aria-label={tr("Add to the app")}>
      <span>{tr("Add to the app")}</span>
      {#each more as t (t.what)}
        <button class="tree-chip" aria-label={addLabel(t)} title={addLabel(t)} onclick={() => onAdd(t)}><Icon name="plus" size={12} />{SHORT[t.what]}</button>
      {/each}
    </div>
  {/if}
  {#if q && shown.length === 0}<p class="muted tree-empty">{tr("Nothing matches “{1}”.", query)}</p>{/if}
</nav>
