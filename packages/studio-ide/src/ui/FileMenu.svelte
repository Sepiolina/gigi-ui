<script lang="ts">
  import { tr } from "../i18n/index.js";
  import type { RecentFile } from "./prefs.js";
  import { shortFolder } from "./prefs.js";
  import Icon from "./Icon.svelte";
  import { leave } from "./motion.js";
  import { menu } from "./overlays.js";

  /**
   * The top bar's File menu (A-39): one labelled button in place of a row of file icons. Save,
   * Undo and Redo stay as buttons beside it.
   */
  interface Props {
    hasDoc: boolean;
    canFormat: boolean;
    /** Recent files (desktop only; empty in a browser). */
    recent: readonly RecentFile[];
    onNewProject: () => void;
    onNewApp: () => void;
    onOpen: () => void;
    onOpenRecent: (r: RecentFile) => void;
    onSave: () => void;
    onSaveAs: () => void;
    /** Opens the window with the translations (A-68). */
    onLanguages: () => void;
    /** Write Markdown docs next to the open file (A-35); omitted when the host cannot write them. */
    onDocs?: (() => void) | undefined;
    onFormat: () => void;
  }

  let { hasDoc, canFormat, recent, onNewProject, onNewApp, onOpen, onOpenRecent, onSave, onSaveAs, onLanguages, onDocs, onFormat }: Props = $props();
  const uid = $props.id();
  let open = $state(false);
  let root = $state<HTMLElement | undefined>(undefined);
  let button = $state<HTMLButtonElement | undefined>(undefined);

  function close(refocus = true): void {
    open = false;
    if (refocus) button?.focus();
  }

  function choose(run: () => void): void {
    close(false);
    run();
  }

  function onWindowPointer(e: PointerEvent): void {
    if (open && root && !root.contains(e.target as Node)) close(false);
  }
</script>

<svelte:window onpointerdown={onWindowPointer} />

<span class="help-menu file-menu" bind:this={root}>
  <button
    class="btn file-btn"
    class:on={open}
    bind:this={button}
    aria-haspopup="menu"
    aria-expanded={open}
    aria-controls="{uid}-menu"
    title={tr("New, open, save, export")}
    onclick={() => (open = !open)}>{tr("File")}<Icon name="chevron-down" size={13} /></button>
  {#if open}
    <div class="menu help-dropdown file-dropdown" id="{uid}-menu" role="menu" aria-label={tr("File")} tabindex="-1" use:menu={{ onClose: close }} out:leave>
      <button role="menuitem" tabindex="-1" onclick={() => choose(onNewProject)}><Icon name="folder" size={14} /><span><b>{tr("New project…")}</b><small>{tr("An app in its own folder, ready for Git")}</small></span></button>
      <button role="menuitem" tabindex="-1" onclick={() => choose(onNewApp)}><Icon name="plus" size={14} /><span><b>{tr("New app")}</b><small>{tr("Blank and unsaved; Save asks where")}</small></span></button>
      <button role="menuitem" tabindex="-1" onclick={() => choose(onOpen)}><Icon name="open" size={14} /><span><b>{tr("Open…")}</b></span><kbd>Ctrl O</kbd></button>
      {#if recent.length > 0}
        <p class="menu-label">{tr("Recent")}</p>
        {#each recent.slice(0, 5) as r (r.path)}
          <button role="menuitem" tabindex="-1" title={r.path} onclick={() => choose(() => onOpenRecent(r))}><Icon name="station" size={14} /><span><b>{r.name}</b><small>{shortFolder(r.path)}</small></span></button>
        {/each}
      {/if}
      <hr />
      <button role="menuitem" tabindex="-1" disabled={!hasDoc} onclick={() => choose(onSave)}><Icon name="save" size={14} /><span><b>{tr("Save")}</b></span><kbd>Ctrl S</kbd></button>
      <button role="menuitem" tabindex="-1" disabled={!hasDoc} onclick={() => choose(onSaveAs)}><Icon name="save-as" size={14} /><span><b>{tr("Save As…")}</b></span><kbd>Ctrl Shift S</kbd></button>
      <button role="menuitem" tabindex="-1" disabled={!hasDoc} onclick={() => choose(onLanguages)}><Icon name="language" size={14} /><span><b>{tr("Languages…")}</b><small>{tr("Translate what operators read")}</small></span></button>
      {#if onDocs}
        <button role="menuitem" tabindex="-1" onclick={() => choose(onDocs)}><Icon name="diagram" size={14} /><span><b>{tr("Export docs…")}</b><small>{tr("Markdown pages with diagrams in docs/")}</small></span></button>
      {/if}
      <hr />
      <button role="menuitem" tabindex="-1" disabled={!canFormat} onclick={() => choose(onFormat)}><Icon name="format" size={14} /><span><b>{tr("Format the code")}</b><small>{tr("Tidy spacing and line breaks")}</small></span></button>
    </div>
  {/if}
</span>
