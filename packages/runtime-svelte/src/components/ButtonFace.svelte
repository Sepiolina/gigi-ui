<script lang="ts">
  import type { GembarqRuntime } from "@gembarq/runtime-core";
  import { pictureUrl } from "../picture-url.svelte.js";
  import WidgetIcon from "./WidgetIcon.svelte";

  /** What stands on a `Button`: its picture or icon, and its words (A-70). */
  interface Props {
    text: string;
    picture: string;
    icon: string;
    /** `picture_at`, worked out; `undefined` for a button with words only. */
    at: string | undefined;
    size: string | undefined;
    /** It has a picture, or a place for one that Studio shows before it is chosen. */
    wanted: boolean;
    runtime: GembarqRuntime;
  }

  let { text, picture, icon, at, size, wanted, runtime }: Props = $props();
  const pic = pictureUrl(() => picture, () => runtime);
  /** The words are only read out, unless there is no picture to tell what the button does. */
  const quiet = $derived(at === "only" && !(wanted && (picture === "" || pic.missing)));
</script>

{#if at}
  <span class="gembarq-btn-pic" data-kind={wanted ? "picture" : "icon"} data-size={size} aria-hidden="true">
    {#if !wanted}
      <WidgetIcon name={icon} />
    {:else if picture === "" || pic.missing}
      <WidgetIcon name="picture" />
    {:else if pic.url !== null}
      <img src={pic.url} alt="" draggable="false" onerror={pic.failed} />
    {/if}
  </span>
{/if}
<span class={quiet ? "gembarq-sr-only" : "gembarq-btn-words"}>{text}</span>
