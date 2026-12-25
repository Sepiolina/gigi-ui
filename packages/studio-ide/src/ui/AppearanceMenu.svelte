<script lang="ts">
  /** How Studio itself looks (A-55): light or dark, its colour and its language (A-69). The app has its own. */
  import { tr } from "../i18n/index.js";
  import Words from "./Words.svelte";
  import Icon from "./Icon.svelte";
  import LanguageChoice from "./LanguageChoice.svelte";
  import PopButton from "./PopButton.svelte";
  import { ACCENTS, type Accent, type Theme, type ThemePref } from "./theme.js";

  interface Props {
    themePref: ThemePref;
    theme: Theme;
    accent: Accent;
    onTheme: (t: ThemePref) => void;
    onAccent: (a: Accent) => void;
  }

  let { themePref, theme, accent, onTheme, onAccent }: Props = $props();
  const MODES: ReadonlyArray<readonly [ThemePref, string, "sun" | "moon" | "half-moon"]> = $derived([
    ["light", tr("Light"), "sun"],
    ["dark", tr("Dark"), "moon"],
    ["system", tr("Automatic"), "half-moon"],
  ]);
</script>

<PopButton label={tr("Appearance")} title={tr("Studio's colours and language")} panel="appearance">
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
  <h3 class="pop-h next">{tr("Studio's language")}</h3>
  <LanguageChoice wide />
  <p class="pop-note"><Words text="Your app keeps its own look and languages: pick them with **Look** in Layout and in File › Languages." /></p>
</PopButton>
