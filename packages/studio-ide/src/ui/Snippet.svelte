<script lang="ts">
  import { tr } from "../i18n/index.js";
  import { copyText, noClipboard } from "./clipboard.js";
  import Icon from "./Icon.svelte";

  /** Lines for a file on the client PC, with a button that copies them. */
  let { text }: { text: string } = $props();
  let copied = $state(false);
  let error = $state<string | null>(null);

  async function copy(): Promise<void> {
    copied = await copyText(text);
    error = copied ? null : noClipboard();
    if (copied) setTimeout(() => (copied = false), 1600);
  }
</script>

<pre class="pc-setup">{text}</pre>
<button class="btn small" onclick={() => void copy()}><Icon name={copied ? "check" : "copy"} size={12} /> {copied ? tr("Copied") : tr("Copy")}</button>
{#if error}<p class="error" role="alert">{error}</p>{/if}
