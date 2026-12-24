<script lang="ts">
  import type { FolderAccess, FolderView } from "@gembarq/runtime-core";

  import type { Say } from "../widget-utils.js";

  interface Props {
    folder: FolderAccess | null;
    view: FolderView | null;
    say: Say;
    /** Offers another folder. */
    choose: boolean;
    disabled: boolean;
    /** On Studio's canvas, where no folder is read. */
    designMode?: boolean;
  }

  /** Where the files come from, with the buttons to look again and to use another folder (A-60). */
  let { folder, view, say, choose, disabled, designMode = false }: Props = $props();
  let asking = $state(false);

  async function pick(): Promise<void> {
    asking = true;
    try {
      await folder?.choose();
    } finally {
      asking = false;
    }
  }
</script>

<div class="gembarq-folder-bar" data-chosen={view?.chosen ?? false}>
  <span class="gembarq-folder-path" title={view?.path || undefined}>
    <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2.5 5.5a1.5 1.5 0 0 1 1.5-1.5h3.6l1.9 2H16a1.5 1.5 0 0 1 1.5 1.5v7A1.5 1.5 0 0 1 16 16H4a1.5 1.5 0 0 1-1.5-1.5z" /></svg>
    <!-- Long paths lose their start, not the folder's own name. -->
    <span><bdi>{view?.path || (designMode ? "The folder on each PC" : view?.loaded ? say("No folder yet") : say("Looking…"))}</bdi></span>
  </span>
  {#if view?.chosen}
    <button type="button" class="gembarq-mini-btn" {disabled} onclick={() => void folder?.useDefault()}>{say("Usual folder")}</button>
  {/if}
  {#if choose && (view?.canChoose ?? true)}
    <button type="button" class="gembarq-mini-btn" disabled={disabled || asking} onclick={() => void pick()}>{say("Other folder…")}</button>
  {/if}
  <button type="button" class="gembarq-mini-btn icon" aria-label={say("Look for new files")} title={say("Look for new files")} data-busy={view?.busy ?? false} {disabled} onclick={() => void folder?.refresh()}>
    <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16 10a6 6 0 1 1-1.8-4.3M16 3v3.2h-3.2" /></svg>
  </button>
</div>
