<script lang="ts">
  import type { OutlineItem } from "../model/outline.js";

  interface Props {
    items: readonly OutlineItem[];
    selected: string | null;
    /** Keys of collapsed rows (stations and groups start expanded). */
    collapsed: Set<string>;
    onSelect: (item: OutlineItem) => void;
    onToggle: (key: string) => void;
  }

  let { items, selected, collapsed, onSelect, onToggle }: Props = $props();
</script>

{#snippet rows(list: readonly OutlineItem[], depth: number)}
  {#each list as item (item.key)}
    {@const open = !collapsed.has(item.key)}
    <li role="treeitem" aria-selected={item.path !== undefined && item.path === selected} aria-expanded={item.children.length ? open : undefined}>
      <div
        class="row kind-{item.kind}"
        class:selected={item.path !== undefined && item.path === selected}
        style:padding-left="{depth * 14 + 4}px"
        data-path={item.path}
      >
        {#if item.children.length}
          <button class="twisty" aria-label={open ? "Collapse" : "Expand"} onclick={() => onToggle(item.key)}>{open ? "▾" : "▸"}</button>
        {:else}
          <span class="twisty"></span>
        {/if}
        {#if item.path !== undefined}
          <button class="label" onclick={() => onSelect(item)} title={item.label}>
            {item.label}
            {#if item.detail}<span class="detail">{item.detail}</span>{/if}
          </button>
        {:else}
          <span class="label heading">{item.label}</span>
        {/if}
      </div>
      {#if item.children.length && open}
        <ul role="group">{@render rows(item.children, depth + 1)}</ul>
      {/if}
    </li>
  {/each}
{/snippet}

<nav class="project-tree" aria-label="Project">
  <ul role="tree">{@render rows(items, 0)}</ul>
</nav>
