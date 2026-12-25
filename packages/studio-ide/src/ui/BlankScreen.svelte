<script lang="ts">
  /**
   * What a blank screen says (A-53): pick one piece, or a ready-made screen to change. It lies
   * over the empty canvas and goes away with the first piece.
   */
  import { tr } from "../i18n/index.js";
  import { widgetInfo } from "../model/catalog.js";
  import { FIRST_PIECES } from "../model/starters.js";
  import { SCREEN_TEMPLATES, type ScreenTemplate } from "../model/templates.js";
  import ScreenPicture from "./ScreenPicture.svelte";

  interface Props {
    /** The canvas shows the current text and can be edited. */
    live: boolean;
    onPiece: (kind: string) => void;
    /** Fills the screen with a ready-made one; absent when the screen already has parts. */
    onFill?: ((t: ScreenTemplate) => void) | undefined;
  }

  let { live, onPiece, onFill }: Props = $props();
</script>

<section class="blank-screen" aria-labelledby="blank-title">
  <h3 id="blank-title">{tr("What goes on this screen?")}</h3>
  <p class="muted">{tr("Pick one thing to start with. You can change it or add more after.")}</p>
  <div class="blank-pieces" role="group" aria-label={tr("Add one thing")}>
    {#each FIRST_PIECES as kind (kind)}
      {@const info = widgetInfo(kind)}
      <button class="blank-piece" class:first={kind === "Button"} disabled={!live} data-tour="piece-{kind}" title={info.blurb} onclick={() => onPiece(kind)}>
        <span class="pi-icon" aria-hidden="true">{info.icon}</span>{info.label}
      </button>
    {/each}
  </div>
  {#if onFill}
    <p class="blank-or"><span>{tr("or start with a finished screen")}</span></p>
    <div class="pic-cards" role="group" aria-label={tr("Finished screens")}>
      {#each SCREEN_TEMPLATES as t (t.id)}
        <button class="pic-card" disabled={!live} title={t.blurb} onclick={() => onFill(t)}><ScreenPicture name={t.id} /><b>{t.title}</b></button>
      {/each}
    </div>
  {/if}
</section>
