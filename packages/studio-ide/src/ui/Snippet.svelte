<script lang="ts">
  import Icon from "./Icon.svelte";

  /** Lines for a file on the client PC, with a button that copies them. */
  let { text }: { text: string } = $props();
  let copied = $state(false);
  let error = $state<string | null>(null);

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      error = null;
      copied = true;
      setTimeout(() => (copied = false), 1600);
    } catch {
      error = "The clipboard is not available here. Select the text and copy it.";
    }
  }
</script>

<pre class="pc-setup">{text}</pre>
<button class="btn small" onclick={() => void copy()}><Icon name={copied ? "check" : "copy"} size={12} /> {copied ? "Copied" : "Copy"}</button>
{#if error}<p class="error" role="alert">{error}</p>{/if}
