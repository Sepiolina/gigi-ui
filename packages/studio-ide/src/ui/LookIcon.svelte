<script lang="ts">
  import type { Look } from "../model/look.js";
  import Icon from "./Icon.svelte";

  /** The coloured tile of a trigger, condition or action (A-47). */
  let { look, size = 26 }: { look: Look; size?: number } = $props();
</script>

<span class="look tone-{look.tone}" style:--look="{size}px" aria-hidden="true"><Icon name={look.icon} size={Math.round(size * 0.58)} /></span>
