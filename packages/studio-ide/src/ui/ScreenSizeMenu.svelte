<script lang="ts">
  /** Other screen sizes to try the layout on, and one's own (A-56). */
  import { tr } from "../i18n/index.js";
  import { MORE_SCREENS, type Breakpoint } from "../model/canvas.js";
  import PopButton from "./PopButton.svelte";
  import ScreenList from "./ScreenList.svelte";
  import Icon from "./Icon.svelte";

  interface Props {
    current: Breakpoint | null;
    screens?: readonly Breakpoint[];
    onPick: (b: Breakpoint) => void;
    /** Offers to go back to the space there is (the Preview). */
    onFree?: () => void;
    label?: string;
  }

  let { current, screens = MORE_SCREENS, onPick, onFree, label }: Props = $props();
  const name = $derived(label ?? tr("Other screen size"));
  let open = $state(false);
  const other = $derived(current !== null && (onFree !== undefined || screens.some((s) => s.id === current.id) || current.id === "own"));

  function pick(b: Breakpoint): void {
    open = false;
    onPick(b);
  }
</script>

<PopButton label={name} title={name} kind="btn screen-btn {other ? 'on' : ''}" panel="screen-panel" bind:open>
  {#snippet button()}<Icon name="station" size={15} />{#if other && current}<span>{current.label}</span>{:else if onFree}<span>{tr("Fits here")}</span>{/if}<Icon name="chevron-down" size={12} />{/snippet}
  <ScreenList {name} {current} {screens} onPick={pick} onFree={onFree ? () => ((open = false), onFree()) : undefined} />
</PopButton>
