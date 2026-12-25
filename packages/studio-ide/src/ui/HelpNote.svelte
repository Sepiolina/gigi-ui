<script lang="ts">
  import { tr } from "../i18n/index.js";
  import Icon from "./Icon.svelte";
  import { setHelpHidden, sheetPrefs } from "./sheet-prefs.svelte.js";

  /**
   * One line of help that can be put away (A-47). Hiding is remembered per topic; the "?"
   * ({@link HelpToggle}) brings it back.
   */
  interface Props {
    topic: string;
    text: string;
  }

  let { topic, text }: Props = $props();
  const shown = $derived(!sheetPrefs.hiddenHelp.includes(topic));
</script>

{#if shown}
  <p class="help-note">
    <Icon name="info" size={14} />
    <span>{text}</span>
    <button type="button" class="link" onclick={() => setHelpHidden(topic, true)}>{tr("Hide")}</button>
  </p>
{/if}
