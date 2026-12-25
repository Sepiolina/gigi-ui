<script lang="ts">
  import { tr } from "../i18n/index.js";
  import Words from "./Words.svelte";
  import { leave } from "./motion.js";
  import { dialog } from "./overlays.js";
  import { onMount } from "svelte";
  import { parseExplain } from "../model/explain.js";
  import HelpLine from "./HelpLine.svelte";

  /** What a diagnostic code means, with an example and the fix (A-36); same text as `gembarq-c explain`. */
  interface Props {
    code: string;
    load: (code: string) => Promise<string | undefined>;
    onClose: () => void;
  }

  let { code, load, onClose }: Props = $props();
  const uid = $props.id();
  let closeBtn = $state<HTMLButtonElement | undefined>(undefined);
  let page = $state<string | null | undefined>(undefined);
  const blocks = $derived(page ? parseExplain(page) : []);
  const title = $derived(blocks[0]?.kind === "title" ? blocks[0].text : code);

  onMount(async () => {
    closeBtn?.focus();
    page = (await load(code).catch(() => undefined)) ?? null;
  });

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  }
</script>

<div class="modal-backdrop" role="presentation" out:leave|global onclick={(e) => e.target === e.currentTarget && onClose()}>
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div class="modal explain" role="dialog" tabindex="-1" aria-modal="true" aria-labelledby="{uid}-title" use:dialog={{ onClose: onClose }} onkeydown={onKeydown}>
    <h3 id="{uid}-title">{title}</h3>
    <div class="explain-body">
      {#if page === undefined}
        <p class="muted">{tr("Loading…")}</p>
      {:else if page === null}
        <p>{tr("There is no explanation for {1} yet.", code)}</p>
      {:else}
        {#each blocks.slice(blocks[0]?.kind === "title" ? 1 : 0) as b, i (i)}
          {#if b.kind === "heading"}
            <h4>{b.text === "Example" ? tr("Example: this shows the problem") : b.text === "Fix" ? tr("Fixed") : b.text}</h4>
          {:else if b.kind === "code"}
            <pre class="explain-code"><code>{b.text}</code></pre>
          {:else if b.kind === "text"}
            <p><HelpLine text={b.text} plain /></p>
          {/if}
        {/each}
      {/if}
    </div>
    <div class="actions">
      <span class="muted"><Words text={"Also in a terminal: `gembarq-c explain {1}`"} values={[code]} /></span>
      <button class="primary" bind:this={closeBtn} onclick={onClose}>{tr("Close")}</button>
    </div>
  </div>
</div>
