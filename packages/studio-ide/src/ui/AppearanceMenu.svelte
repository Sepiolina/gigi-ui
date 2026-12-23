<script lang="ts">
  /** How Studio itself looks (A-55): light or dark, and its colour. The app has its own look. */
  import Icon from "./Icon.svelte";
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
  const MODES: ReadonlyArray<readonly [ThemePref, string, "sun" | "moon" | "half-moon"]> = [
    ["light", "Light", "sun"],
    ["dark", "Dark", "moon"],
    ["system", "Automatic", "half-moon"],
  ];
</script>

<PopButton label="Appearance" title="Studio's colours, light or dark" panel="appearance">
  {#snippet button()}<Icon name="palette" />{/snippet}
  <h3 class="pop-h">Studio's appearance</h3>
  <div class="segmented wide" role="radiogroup" aria-label="Brightness">
    {#each MODES as [id, label, icon] (id)}
      <button type="button" role="radio" aria-checked={themePref === id} class:active={themePref === id} title={id === "system" ? `The same as this computer (${theme} now)` : undefined} onclick={() => onTheme(id)}><Icon name={icon} size={14} />{label}</button>
    {/each}
  </div>
  <div class="swatches" role="radiogroup" aria-label="Colour">
    {#each ACCENTS as a (a.id)}
      <button type="button" role="radio" class="swatch" aria-checked={accent === a.id} aria-label={a.label} title={a.label} style:--swatch={a.color} onclick={() => onAccent(a.id)}>{#if accent === a.id}<Icon name="check" size={13} />{/if}</button>
    {/each}
  </div>
  <p class="pop-note">Your app keeps its own look: pick it with <b>Look</b> in Layout.</p>
</PopButton>
