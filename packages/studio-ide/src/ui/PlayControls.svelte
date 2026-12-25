<script lang="ts">
  /**
   * Play, Pause and Stop (A-71): the same place in every part of Studio, with F5, F7 and F8. The
   * menu beside them plays one screen and says where and how large the app opens.
   */
  import { tr } from "../i18n/index.js";
  import { ALL_SCREENS, type Breakpoint } from "../model/canvas.js";
  import Icon from "./Icon.svelte";
  import type { PlayIn } from "./layout.js";
  import PopButton from "./PopButton.svelte";
  import type { PlayState } from "./PreviewPane.svelte";
  import ScreenList from "./ScreenList.svelte";

  export interface PlayChoices {
    readonly where: PlayIn;
    readonly size: Breakpoint;
    readonly onTop: boolean;
  }

  interface Props {
    doing: PlayState;
    choices: PlayChoices;
    /** The screen Layout and Events show, for **Play this screen**. */
    screen: string | null;
    /** The window can stay in front of Studio (desktop). */
    canStayOnTop: boolean;
    onPlay: () => void;
    onPlayScreen: () => void;
    onPause: () => void;
    onStop: () => void;
    onChoices: (c: PlayChoices) => void;
  }

  let { doing, choices, screen, canStayOnTop, onPlay, onPlayScreen, onPause, onStop, onChoices }: Props = $props();
  let open = $state(false);
  const on = $derived(doing === "running" || doing === "paused");
</script>

<div class="play-controls" class:on role="group" aria-label={tr("Play")}>
  <button class="icon-btn play-btn" data-tour="play" aria-label={on ? tr("Restart") : tr("Play")} title={on ? tr("Start the app again (F5)") : tr("Play your app (F5)")} aria-busy={doing === "starting"} onclick={onPlay}
    ><Icon name={on ? "restart" : "play"} size={16} /></button
  >
  <button class="icon-btn" aria-label={doing === "paused" ? tr("Go on") : tr("Pause")} aria-pressed={doing === "paused"} title={doing === "paused" ? tr("Let the app go on (F7)") : tr("Stop the time in the app, to look at it (F7)")} disabled={!on} onclick={onPause}
    ><Icon name="pause" size={16} /></button
  >
  <button class="icon-btn" aria-label={tr("Stop")} title={tr("Stop the app (F8)")} disabled={!on} onclick={onStop}><Icon name="stop" size={15} /></button>
  <PopButton label={tr("How to play")} title={tr("Play one screen; where and how large the app opens")} kind="icon-btn slim" panel="play-panel" bind:open>
    {#snippet button()}<Icon name="chevron-down" size={12} />{/snippet}
    <button type="button" class="btn wide" disabled={screen === null} onclick={() => ((open = false), onPlayScreen())}><Icon name="play-screen" size={15} />{screen === null ? tr("Play this screen") : tr("Play the screen {1}", screen)}<kbd>F6</kbd></button>
    <h3 class="pop-h next">{tr("Where")}</h3>
    <div class="segmented wide" role="radiogroup" aria-label={tr("Where")}>
      <button type="button" role="radio" aria-checked={choices.where === "window"} class:active={choices.where === "window"} title={tr("At its real size, as on the client PC")} onclick={() => onChoices({ ...choices, where: "window" })}><Icon name="window" size={14} />{tr("Its own window")}</button>
      <button type="button" role="radio" aria-checked={choices.where === "studio"} class:active={choices.where === "studio"} title={tr("In Preview, for a computer with one small screen")} onclick={() => onChoices({ ...choices, where: "studio" })}><Icon name="preview" size={14} />{tr("Inside Studio")}</button>
    </div>
    {#if choices.where === "window"}
      <h3 class="pop-h next">{tr("Size of the window")}</h3>
      <ScreenList name={tr("Size of the window")} screens={ALL_SCREENS} current={choices.size} onPick={(size) => onChoices({ ...choices, size })} />
      {#if canStayOnTop}
        <label class="check"><input type="checkbox" checked={choices.onTop} onchange={(e) => onChoices({ ...choices, onTop: e.currentTarget.checked })} />{tr("Keep the window in front of Studio")}</label>
      {/if}
    {/if}
  </PopButton>
</div>
