<script lang="ts">
  /** Pictures of the looks an app can have (A-55); picking one changes the app at once. */
  import { tr } from "../i18n/index.js";
  import type { ThemeDescriptor } from "@gembarq/ir-types";
  import { THEME_GROUPS } from "../model/looks.js";
  import Icon from "./Icon.svelte";

  interface Props {
    current: string;
    disabled?: boolean;
    onPick: (id: string) => void;
  }

  let { current, disabled = false, onPick }: Props = $props();

  const css = (t: ThemeDescriptor): string =>
    `--t-radius:${t.radius / 2}px;${Object.entries(t.colors).map(([part, c]) => `--t-${part}:${c}`).join(";")}`;
</script>

<div class="theme-grid" role="radiogroup" aria-label={tr("Look of the app")}>
  {#each THEME_GROUPS as g (g.label)}
    <p class="theme-group">{g.label}</p>
    {#each g.themes as t (t.id)}
      <button type="button" role="radio" class="theme-card" class:on={current === t.id} aria-checked={current === t.id} aria-label={tr(t.label)} title={tr(t.doc)} data-theme-id={t.id} {disabled} onclick={() => onPick(t.id)}>
        <span class="theme-pic" data-style={t.style} style={css(t)} aria-hidden="true">
          <i class="t-title"></i>
          <span class="t-box"><i class="t-line"></i><i class="t-line short"></i></span>
          <span class="t-row"><i class="t-main"></i><i class="t-side"></i></span>
          {#if current === t.id}<span class="t-check"><Icon name="check" size={12} /></span>{/if}
        </span>
        <span class="theme-name">{tr(t.label)}</span>
      </button>
    {/each}
  {/each}
</div>
