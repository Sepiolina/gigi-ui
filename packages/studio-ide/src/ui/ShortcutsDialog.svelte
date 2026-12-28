<script lang="ts" module>
  import { listTexts, tr } from "../i18n/index.js";

  /** Every Studio shortcut, grouped by where it works (A-33). `Mod` is Ctrl (⌘ on macOS). */
  export const SHORTCUTS: readonly { readonly group: string; readonly items: readonly (readonly [string, string])[] }[] = [
    {
      group: "Play",
      items: [
        ["F5", "Play the app, or start it again"],
        ["F6", "Play the screen you are working on"],
        ["F7", "Pause the app, or let it go on"],
        ["F8", "Stop the app"],
        ["F11", "The whole screen without borders, for Studio or for the app that plays; again for the window"],
      ],
    },
    {
      group: "Files",
      items: [
        ["Mod+O", "Open a file"],
        ["Mod+S", "Save"],
        ["Mod+Shift+S", "Save as"],
      ],
    },
    {
      group: "Editing",
      items: [
        ["Mod+Z", "Undo (canvas, sheet, Inspector and code share one history)"],
        ["Mod+Y", "Redo (also Mod+Shift+Z)"],
        ["Shift+Alt+F", "Format the document (code view)"],
        ["Enter", "Apply a value you are editing"],
        ["Esc", "Cancel editing a value"],
        ["Right-click", "What you can do with it (outline, canvas, Event Sheet); also Shift+F10"],
      ],
    },
    {
      group: "Panels",
      items: [
        ["Mod+B", "Show or hide the outline"],
        ["Mod+Alt+B", "Show or hide the Inspector"],
        ["Mod+J", "Show or hide the bottom panel"],
        ["Mod+/", "This list of shortcuts"],
        ["F1", "Help menu: guides, signing setup, examples"],
      ],
    },
    {
      group: "Layout canvas",
      items: [
        ["Mod+=", "Zoom in (also Mod+wheel)"],
        ["Mod+-", "Zoom out"],
        ["Mod+0", "Fit the screen to the window"],
        ["Mod+D", "Make a copy of the selected widget"],
        ["Delete", "Delete the selected widget"],
      ],
    },
    {
      group: "Event Sheet",
      items: [
        ["← →", "Switch between App and station tabs"],
        ["Home / End", "First or last tab"],
        ["↑ ↓", "Go from event to event"],
        ["Enter", "Add an action to the event"],
        ["← / →", "Fold or unfold the event"],
        ["Alt+↑ ↓", "Move the event up or down"],
        ["Mod+D", "Copy the event"],
        ["Delete", "Delete the event (Undo brings it back)"],
      ],
    },
    {
      group: "Code",
      items: [
        ["Mod+Space", "Show suggestions (they also open while you type)"],
        ["Tab", "Take the suggestion"],
        ["F12", "Go to where a name is declared (also Mod+click)"],
        ["Mod+F", "Find and replace"],
        ["Mod+Shift+[ ]", "Fold or unfold a block"],
      ],
    },
    {
      group: "Diagrams",
      items: [
        ["Mod+= / Mod+-", "Zoom in or out (also Mod+wheel)"],
        ["Mod+0", "Fit the diagram to the window"],
        ["Space", "Select a box (details below the diagram)"],
        ["Enter", "Select a box; again shows it in the code"],
        ["- / +", "Fold or unfold the steps under a box"],
      ],
    },
  ];
  /** What is not printed on a key; the keys are the same in every language. */
  const WORDS = listTexts(["Right-click"]);
  listTexts(SHORTCUTS.flatMap((g) => [g.group, ...g.items.map(([, what]) => what)]));
</script>

<script lang="ts">
  import { leave } from "./motion.js";
  import { dialog } from "./overlays.js";
  import { onMount } from "svelte";

  interface Props {
    onClose: () => void;
  }

  let { onClose }: Props = $props();
  const uid = $props.id();
  let closeBtn = $state<HTMLButtonElement | undefined>(undefined);
  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform ?? "");

  const modKey = mac ? "⌘" : "Ctrl";

  onMount(() => closeBtn?.focus());

  /** The keys of a combination; `null` stands between two ways to do the same. */
  function keys(combo: string): (string | null)[] {
    const one = (c: string): string[] => c.split(/(?<=.)\+(?=.)/).map((k) => (k === "Mod" ? modKey : k));
    return combo.split(" / ").flatMap((c, i) => (i === 0 ? one(c) : [null, ...one(c)]));
  }

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === "Escape" || ((e.ctrlKey || e.metaKey) && e.key === "/")) {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key === "Tab") {
      e.preventDefault();
      closeBtn?.focus();
    }
  }
</script>

<div class="modal-backdrop" role="presentation" out:leave|global onclick={(e) => e.target === e.currentTarget && onClose()}>
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div class="modal shortcuts" role="dialog" tabindex="-1" aria-modal="true" aria-labelledby="{uid}-title" use:dialog={{ onClose: onClose }} onkeydown={onKeydown}>
    <h3 id="{uid}-title">{tr("Keyboard shortcuts")}</h3>
    <div class="shortcut-groups">
      {#each SHORTCUTS as g (g.group)}
        <section aria-label={tr(g.group)}>
          <h4>{tr(g.group)}</h4>
          <dl>
            {#each g.items as [combo, what] (combo)}
              <dt>{#each keys(combo) as k, i (i)}{#if k === null}<span> / </span>{:else}<kbd>{WORDS.includes(k) ? tr(k) : k}</kbd>{/if}{/each}</dt>
              <dd>{tr(what).replaceAll("Mod", modKey)}</dd>
            {/each}
          </dl>
        </section>
      {/each}
    </div>
    <div class="actions">
      <button class="primary" bind:this={closeBtn} onclick={onClose}>{tr("Close")}</button>
    </div>
  </div>
</div>
