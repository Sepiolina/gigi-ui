<script lang="ts">
  import { setHelpHidden, sheetPrefs } from "./sheet-prefs.svelte.js";

  /** Shows or hides the help line of `topic`, see `HelpNote.svelte`. */
  let { topic }: { topic: string } = $props();
  const shown = $derived(!sheetPrefs.hiddenHelp.includes(topic));
</script>

<button type="button" class="icon help-toggle" aria-label={shown ? "Hide help" : "Show help"} title={shown ? "Hide help" : "Show help"} aria-pressed={shown} onclick={() => setHelpHidden(topic, shown)}>?</button>
