<script lang="ts">
  import { tr } from "../i18n/index.js";
  import { onMount } from "svelte";
  import { matchesPick, type PickItem } from "../model/catalog.js";
  import type { Look } from "../model/look.js";
  import Icon from "./Icon.svelte";
  import LookIcon from "./LookIcon.svelte";
  import { sheetPrefs } from "./sheet-prefs.svelte.js";

  /**
   * The list part of a step's panel (A-32, A-47): plain-language rows grouped by kind, a search
   * box, one button per group, arrow keys and Enter.
   */
  interface Props {
    title: string;
    items: readonly PickItem[];
    lookOf: (item: PickItem) => Look;
    onPick: (item: PickItem) => void;
    /** What to do when the list is empty. */
    empty?: string | undefined;
  }

  let { title, items, lookOf, onPick, empty }: Props = $props();
  const uid = $props.id();
  let query = $state("");
  let group = $state<string | null>(null);
  let active = $state(0);
  let input = $state<HTMLInputElement | undefined>(undefined);
  let listEl = $state<HTMLElement | undefined>(undefined);

  const names = $derived([...new Set(items.map((i) => i.group))]);
  const found = $derived(items.filter((i) => (query.trim() ? matchesPick(i, query) : group === null || i.group === group)));
  const groups = $derived.by(() => {
    const out = new Map<string, PickItem[]>();
    for (const i of found) out.set(i.group, [...(out.get(i.group) ?? []), i]);
    let index = 0;
    return [...out].map(([name, list]) => ({ name, items: list.map((item) => ({ item, index: index++ })) }));
  });
  /** In the order drawn, which the arrow keys follow. */
  const shown = $derived(groups.flatMap((g) => g.items.map((x) => x.item)));

  onMount(() => input?.focus());

  function move(to: number): void {
    if (shown.length === 0) return;
    active = (to + shown.length) % shown.length;
    queueMicrotask(() => listEl?.querySelector(".active")?.scrollIntoView?.({ block: "nearest" }));
  }

  function onKey(e: KeyboardEvent): void {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      move(active + (e.key === "ArrowDown" ? 1 : -1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const it = shown[active];
      if (it) onPick(it);
    }
  }
</script>

<label class="picker-search">
  <Icon name="search" size={15} />
  <input
    bind:this={input}
    type="search"
    placeholder={tr("Type to find…")}
    aria-label={tr("Search {1}", title.toLowerCase())}
    aria-controls="{uid}-list"
    aria-activedescendant={shown.length ? `${uid}-${active}` : undefined}
    bind:value={query}
    oninput={() => (active = 0)}
    onkeydown={onKey}
  />
</label>
{#if names.length > 1 && !query.trim()}
  <div class="picker-cats" role="group" aria-label={tr("Kinds")}>
    {#each [null, ...names] as n (n)}
      <button type="button" class="cat" aria-pressed={group === n} onclick={() => { group = n; active = 0; input?.focus(); }}>{n ?? tr("All")}</button>
    {/each}
  </div>
{/if}
<div class="picker-list" id="{uid}-list" role="listbox" aria-label={title} bind:this={listEl}>
  {#each groups as g (g.name)}
    <div class="picker-group" role="presentation">{g.name}</div>
    {#each g.items as { item, index } (item.src + item.label)}
      <button
        type="button"
        id="{uid}-{index}"
        role="option"
        tabindex="-1"
        aria-selected={index === active}
        class:active={index === active}
        title={item.src}
        onpointermove={() => (active = index)}
        onclick={() => onPick(item)}
      >
        <LookIcon look={lookOf(item)} size={28} />
        <span class="pick-label">{item.label}</span>
        {#if sheetPrefs.showCode}<code class="pick-src">{item.src.split("\n")[0]}</code>{/if}
      </button>
    {/each}
  {:else}
    <p class="muted picker-empty">{query ? tr("Nothing matches “{1}”.", query) : (empty ?? tr("Nothing to pick here yet."))}</p>
  {/each}
</div>
