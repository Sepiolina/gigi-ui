<script lang="ts">
  import { onMount } from "svelte";
  import { matchesPick, type PickItem } from "../model/catalog.js";

  /**
   * Pick-from-a-list panel for the Event Sheet (Construct-style): plain-language rows grouped
   * by kind, a search box on top, arrow keys + Enter, and an escape hatch to type code.
   */
  interface Props {
    title: string;
    items: readonly PickItem[];
    onPick: (item: PickItem) => void;
    onCode: () => void;
    onClose: () => void;
    /** One or two plain sentences under the title: what this list is for. */
    intro?: string;
    /** What to do when nothing in the list fits (shown with an example when the list is empty). */
    empty?: string;
  }

  let { title, items, onPick, onCode, onClose, intro, empty }: Props = $props();
  let query = $state("");
  let active = $state(0);
  let input = $state<HTMLInputElement | undefined>(undefined);

  const shown = $derived(items.filter((i) => matchesPick(i, query)));
  const groups = $derived.by(() => {
    const out: { name: string; items: { item: PickItem; index: number }[] }[] = [];
    shown.forEach((item, index) => {
      let g = out.find((x) => x.name === item.group);
      if (!g) out.push((g = { name: item.group, items: [] }));
      g.items.push({ item, index });
    });
    return out;
  });

  $effect(() => {
    void query;
    active = 0;
  });

  onMount(() => input?.focus());

  function onKey(e: KeyboardEvent): void {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      active = Math.min(shown.length - 1, active + 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      active = Math.max(0, active - 1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const it = shown[active];
      if (it) onPick(it);
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  }
</script>

<div class="picker" role="dialog" aria-label={title}>
  <header>
    <strong>{title}</strong>
    <button class="icon" aria-label="Close" onclick={onClose}>✕</button>
  </header>
  {#if intro}<p class="picker-intro">{intro}</p>{/if}
  <input
    bind:this={input}
    type="search"
    placeholder="Search…"
    aria-label="Search {title.toLowerCase()}"
    bind:value={query}
    onkeydown={onKey}
  />
  <div class="picker-list" role="listbox" aria-label={title}>
    {#each groups as g (g.name)}
      <div class="picker-group" role="presentation">{g.name}</div>
      {#each g.items as { item, index } (item.src + item.label)}
        <button
          role="option"
          aria-selected={index === active}
          class:active={index === active}
          title={item.src}
          onmouseenter={() => (active = index)}
          onclick={() => onPick(item)}
        >
          <span class="pick-icon" aria-hidden="true">{item.icon}</span>
          <span class="pick-label">{item.label}</span>
          <code class="pick-src">{item.src}</code>
        </button>
      {/each}
    {:else}
      <p class="muted picker-empty">{query ? `Nothing matches “${query}”.` : (empty ?? "Nothing to pick here yet.")}</p>
    {/each}
  </div>
  <footer>
    <button class="link" onclick={onCode}>Write it as code instead</button>
  </footer>
</div>
