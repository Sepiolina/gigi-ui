<script lang="ts">
  import { tick } from "svelte";
  import type { Guide } from "../model/guides.js";
  import type { StudioExample } from "./api.js";
  import Icon from "./Icon.svelte";

  /** The top bar's Help menu (A-34): guides, signing setup, shortcuts, examples and About. F1 opens it. */
  interface Props {
    guides: readonly Guide[];
    examples: readonly StudioExample[];
    open?: boolean;
    onGuide: (id: string) => void;
    onSigning: () => void;
    onShortcuts: () => void;
    onExample: (ex: StudioExample) => void;
    onAbout: () => void;
    /** Write Markdown docs next to the open file (A-35); omitted when no file is open or the host cannot write. */
    onDocs?: () => void;
  }

  let { guides, examples, open = $bindable(false), onGuide, onSigning, onShortcuts, onExample, onAbout, onDocs }: Props = $props();
  const uid = $props.id();
  let root = $state<HTMLElement | undefined>(undefined);
  let button = $state<HTMLButtonElement | undefined>(undefined);
  let menu = $state<HTMLElement | undefined>(undefined);

  const items = (): HTMLElement[] => [...(menu?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];

  // Focus the first item whenever the menu opens (from the button or from F1).
  $effect(() => {
    if (open) void tick().then(() => items()[0]?.focus());
  });

  function close(refocus = true): void {
    open = false;
    if (refocus) button?.focus();
  }

  function choose(run: () => void): void {
    close(false);
    run();
  }

  function onKeydown(e: KeyboardEvent): void {
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const d = e.key === "ArrowDown" ? 1 : -1;
      list[(i + d + list.length) % list.length]?.focus();
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      (e.key === "Home" ? list[0] : list[list.length - 1])?.focus();
    } else if (e.key === "Tab") {
      close(false);
    }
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
    aria-label="Help"
    aria-haspopup="menu"
    aria-expanded={open}
    aria-controls="{uid}-menu"
    title="Help, guides and shortcuts (F1)"
    onclick={() => (open = !open)}><span class="help-glyph" aria-hidden="true">?</span></button>
  {#if open}
    <!-- svelte-ignore a11y_interactive_supports_focus -->
    <div class="menu help-dropdown" id="{uid}-menu" role="menu" aria-label="Help" bind:this={menu} onkeydown={onKeydown}>
      <p class="menu-label" id="{uid}-guides">Step-by-step guides</p>
      {#each guides as g (g.id)}
        <button role="menuitem" tabindex="-1" onclick={() => choose(() => onGuide(g.id))}>
          <Icon name="sparkle" size={14} /><span><b>{g.title}</b><small>{g.blurb}</small></span>
        </button>
      {/each}
      <hr />
      <button role="menuitem" tabindex="-1" onclick={() => choose(onSigning)}><Icon name="publish" size={14} /><span><b>Set up signing…</b><small>Keys and station trust files</small></span></button>
      {#if onDocs}
        <button role="menuitem" tabindex="-1" onclick={() => choose(onDocs)}><Icon name="diagram" size={14} /><span><b>Export docs…</b><small>Markdown pages with diagrams in docs/</small></span></button>
      {/if}
      <button role="menuitem" tabindex="-1" onclick={() => choose(onShortcuts)}><Icon name="keyboard" size={14} /><span><b>Keyboard shortcuts</b></span><kbd>Ctrl /</kbd></button>
      {#if examples.length > 0}
        <hr />
        <p class="menu-label">Examples</p>
        {#each examples as ex (ex.id)}
          <button role="menuitem" tabindex="-1" onclick={() => choose(() => onExample(ex))}><Icon name="station" size={14} /><span><b>{ex.title}</b></span></button>
        {/each}
      {/if}
      <hr />
      <button role="menuitem" tabindex="-1" onclick={() => choose(onAbout)}><Icon name="info" size={14} /><span><b>About Gembarq Studio</b></span></button>
    </div>
  {/if}
</span>
