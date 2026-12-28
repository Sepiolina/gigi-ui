<script lang="ts">
  /** How Studio itself looks (A-55): light or dark, its colour and its language (A-69). The app has its own. */
  import { tr } from "../i18n/index.js";
  import Words from "./Words.svelte";
  import Icon from "./Icon.svelte";
  import LanguageChoice from "./LanguageChoice.svelte";
  import PopButton from "./PopButton.svelte";
  import type { StudioSize } from "../host.js";
  import { ACCENTS, type Accent, type Theme, type ThemePref } from "./theme.js";

  interface Props {
    themePref: ThemePref;
    theme: Theme;
    accent: Accent;
    onTheme: (t: ThemePref) => void;
    onAccent: (a: Accent) => void;
    /** Reads or sets how large Studio is drawn (A-79); left out where the browser does that. */
    onSize?: ((percent?: number) => Promise<StudioSize>) | undefined;
  }

  let { themePref, theme, accent, onTheme, onAccent, onSize }: Props = $props();
  const SIZES = [70, 80, 90, 100, 110, 125, 150, 175];
  let open = $state(false);
  let size = $state<StudioSize | null>(null);
  // Read each time the menu opens: the window may have another size now.
  $effect(() => {
    if (open) void onSize?.().then((s) => (size = s), () => undefined);
  });
  const step = (to: number | undefined): void => {
    if (to !== undefined) void onSize?.(to).then((s) => (size = s), () => undefined);
  };
  const MODES: ReadonlyArray<readonly [ThemePref, string, "sun" | "moon" | "half-moon"]> = $derived([
    ["light", tr("Light"), "sun"],
    ["dark", tr("Dark"), "moon"],
    ["system", tr("Automatic"), "half-moon"],
  ]);
</script>

<PopButton label={tr("Appearance")} title={tr("Studio's colours and language")} panel="appearance" bind:open>
  {#snippet button()}<Icon name="palette" />{/snippet}
  <h3 class="pop-h">{tr("Studio's appearance")}</h3>
  <div class="segmented wide" role="radiogroup" aria-label={tr("Brightness")}>
    {#each MODES as [id, label, icon] (id)}
      <button type="button" role="radio" aria-checked={themePref === id} class:active={themePref === id} title={id === "system" ? tr("The same as this computer ({1} now)", theme === "dark" ? tr("dark") : tr("light")) : undefined} onclick={() => onTheme(id)}><Icon name={icon} size={14} />{label}</button>
    {/each}
  </div>
  <div class="swatches" role="radiogroup" aria-label={tr("Colour")}>
    {#each ACCENTS as a (a.id)}
      <button type="button" role="radio" class="swatch" aria-checked={accent === a.id} aria-label={a.label} title={a.label} style:--swatch={a.color} onclick={() => onAccent(a.id)}>{#if accent === a.id}<Icon name="check" size={13} />{/if}</button>
    {/each}
  </div>
  {#if onSize && size}
    <h3 class="pop-h next">{tr("Studio's size")}</h3>
    <div class="size-steps" role="group" aria-label={tr("Studio's size")}>
      <button type="button" class="icon-btn" aria-label={tr("Smaller")} title={tr("Smaller")} disabled={size.wanted <= SIZES[0]!} onclick={() => step(SIZES.filter((s) => s < size!.wanted).at(-1))}><Icon name="minus" size={14} /></button>
      <button type="button" class="btn" title={tr("Back to the normal size")} onclick={() => step(100)}>{size.wanted} %</button>
      <button type="button" class="icon-btn" aria-label={tr("Larger")} title={tr("Larger")} disabled={size.wanted >= SIZES.at(-1)!} onclick={() => step(SIZES.find((s) => s > size!.wanted))}><Icon name="plus" size={14} /></button>
    </div>
    {#if size.drawn < size.wanted - 1}<p class="pop-note">{tr("Drawn at {1} % now, so that all of Studio fits in this window.", size.drawn)}</p>{/if}
  {/if}
  <h3 class="pop-h next">{tr("Studio's language")}</h3>
  <LanguageChoice wide />
  <p class="pop-note"><Words text="Your app keeps its own look and languages: pick them with **Look** in Layout and in File › Languages." /></p>
</PopButton>
