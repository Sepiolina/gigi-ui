<script lang="ts">
  /** Picks a drawing that comes with Gembarq (A-70). */
  import { tr } from "../i18n/index.js";
  import type { Snippet } from "svelte";
  import { findIcons, iconLabel, iconNamed } from "../model/own-look.js";
  import Icon from "./Icon.svelte";
  import PopButton from "./PopButton.svelte";

  interface Props {
    /** Name of the icon now, or `null`. */
    value: string | null;
    disabled?: boolean;
    /** Only the drawing on the button, for the canvas bar. */
    short?: boolean;
    onPick: (name: string | null) => void;
    /** More below the icons. It gets a way to close the panel. */
    more?: Snippet<[() => void]>;
  }

  let { value, disabled = false, short = false, onPick, more }: Props = $props();
  let open = $state(false);
  let query = $state("");
  const now = $derived(iconNamed(value));
  const found = $derived(findIcons(query));

  $effect(() => {
    if (!open) query = "";
  });

  function pick(name: string | null): void {
    open = false;
    if (name !== value) onPick(name);
  }
</script>

{#snippet drawing(path: string, size: number)}
  <svg class="icon-svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={path} /></svg>
{/snippet}

<PopButton label={tr("Choose an icon")} title={now ? tr("Icon: {1}", iconLabel(now.name)) : tr("Choose an icon")} kind={short ? "icon-btn small" : "asset-btn"} panel="icon-panel" {disabled} bind:open>
  {#snippet button()}
    {#if now}{@render drawing(now.path, 15)}{:else}<Icon name="shapes" size={15} />{/if}
    {#if !short}<span class="asset-name">{now ? iconLabel(now.name) : `${tr("Choose an icon")}…`}</span>{/if}
  {/snippet}
  <input class="icon-search" type="search" placeholder={tr("Find an icon…")} aria-label={tr("Find an icon")} bind:value={query} />
  <div class="icon-grid" role="radiogroup" aria-label={tr("Icons")}>
    {#if query === ""}
      <button type="button" role="radio" class="icon-choice" aria-checked={now === undefined} aria-label={tr("No icon")} title={tr("No icon")} onclick={() => pick(null)}><span class="no-icon" aria-hidden="true"></span></button>
    {/if}
    {#each found as i (i.name)}
      <button type="button" role="radio" class="icon-choice" aria-checked={i.name === now?.name} aria-label={iconLabel(i.name)} title={iconLabel(i.name)} onclick={() => pick(i.name)}>{@render drawing(i.path, 20)}</button>
    {:else}
      <p class="muted">{tr("No icon matches “{1}”.", query)}</p>
    {/each}
  </div>
  {@render more?.(() => (open = false))}
</PopButton>
