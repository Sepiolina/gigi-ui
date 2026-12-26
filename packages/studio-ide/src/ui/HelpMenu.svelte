<script lang="ts">
  import { tr } from "../i18n/index.js";
  import type { Guide } from "../model/guides.js";
  import type { StudioExample } from "./api.js";
  import Icon from "./Icon.svelte";
  import { leave } from "./motion.js";
  import { menu } from "./overlays.js";

  /** The top bar's Help menu (A-34): guides, signing setup, shortcuts, examples and About. F1 opens it. Export docs moved to the File menu (A-39). */
  interface Props {
    guides: readonly Guide[];
    examples: readonly StudioExample[];
    open?: boolean;
    onGuide: (id: string) => void;
    onSigning: () => void;
    onShortcuts: () => void;
    /** Opens the window that builds and tries a text pattern (A-62). */
    onPattern: () => void;
    /** Log files on the client PC (A-75). */
    onLogFiles: () => void;
    /** Updates of Studio (A-77); absent where it cannot update itself. */
    onUpdates?: (() => void) | undefined;
    /** A newer version, marked on the button until it is installed. */
    newer?: string | undefined;
    onExample: (ex: StudioExample) => void;
    onAbout: () => void;
  }

  let { guides, examples, open = $bindable(false), onGuide, onSigning, onShortcuts, onPattern, onLogFiles, onUpdates, newer, onExample, onAbout }: Props = $props();
  const uid = $props.id();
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

<span class="help-menu" bind:this={root}>
  <button
    class="icon-btn"
    class:on={open}
    bind:this={button}
    aria-label={newer ? tr("Help: Gembarq Studio {1} is here", newer) : tr("Help")}
    aria-haspopup="menu"
    aria-expanded={open}
    aria-controls="{uid}-menu"
    title={tr("Help, guides and shortcuts (F1)")}
    onclick={() => (open = !open)}><span class="help-glyph" aria-hidden="true">?</span>{#if newer}<span class="update-dot" aria-hidden="true"></span>{/if}</button>
  {#if open}
    <div class="menu help-dropdown" id="{uid}-menu" role="menu" aria-label={tr("Help")} tabindex="-1" use:menu={{ onClose: close }} out:leave>
      {#if newer && onUpdates}
        <button class="newer" role="menuitem" tabindex="-1" onclick={() => choose(onUpdates)}><Icon name="update" size={14} /><span><b>{tr("Update to {1}…", newer)}</b><small>{tr("A newer Gembarq Studio is here")}</small></span></button>
        <hr />
      {/if}
      <p class="menu-label" id="{uid}-guides">{tr("Step-by-step guides")}</p>
      {#each guides as g (g.id)}
        <button role="menuitem" tabindex="-1" onclick={() => choose(() => onGuide(g.id))}>
          <Icon name="guide" size={14} /><span><b>{g.title}</b><small>{g.blurb}</small></span>
        </button>
      {/each}
      <hr />
      <button role="menuitem" tabindex="-1" onclick={() => choose(onSigning)}><Icon name="publish" size={14} /><span><b>{tr("Set up signing…")}</b><small>{tr("Keys and PC trust files")}</small></span></button>
      <button role="menuitem" tabindex="-1" onclick={() => choose(onLogFiles)}><Icon name="disk" size={14} /><span><b>{tr("Where logs go…")}</b><small>{tr("Log files on each client PC")}</small></span></button>
      <button role="menuitem" tabindex="-1" onclick={() => choose(onPattern)}><Icon name="search" size={14} /><span><b>{tr("Try a text pattern…")}</b><small>{tr("Find or check parts of a text")}</small></span></button>
      <button role="menuitem" tabindex="-1" onclick={() => choose(onShortcuts)}><Icon name="keyboard" size={14} /><span><b>{tr("Keyboard shortcuts")}</b></span><kbd>Ctrl /</kbd></button>
      {#if examples.length > 0}
        <hr />
        <p class="menu-label">{tr("Examples")}</p>
        {#each examples as ex (ex.id)}
          <button role="menuitem" tabindex="-1" onclick={() => choose(() => onExample(ex))}><Icon name="station" size={14} /><span><b>{ex.title}</b></span></button>
        {/each}
      {/if}
      <hr />
      {#if onUpdates && !newer}<button role="menuitem" tabindex="-1" onclick={() => choose(onUpdates)}><Icon name="update" size={14} /><span><b>{tr("Look for updates…")}</b></span></button>{/if}
      <button role="menuitem" tabindex="-1" onclick={() => choose(onAbout)}><Icon name="info" size={14} /><span><b>{tr("About Gembarq Studio")}</b></span></button>
    </div>
  {/if}
</span>
