<script lang="ts">
  /** The languages Studio itself has, each under its own name (A-69). */
  import { STUDIO_LANGUAGES, studioLanguage, tr } from "../i18n/index.js";
  import { chooseLanguage } from "./language.svelte.js";

  let { wide = false }: { wide?: boolean } = $props();
</script>

<div class="segmented" class:wide role="radiogroup" aria-label={tr("Studio's language")} data-testid="studio-language">
  {#each STUDIO_LANGUAGES as l (l.code)}
    <button type="button" role="radio" lang={l.code} aria-checked={studioLanguage() === l.code} class:active={studioLanguage() === l.code} onclick={() => void chooseLanguage(l.code)}>{l.name}</button>
  {/each}
</div>
