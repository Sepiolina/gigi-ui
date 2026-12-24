<script lang="ts" module>
  /** What to do with unsaved changes before opening another file or closing (A-32). */
  export type UnsavedChoice = "save" | "discard" | "cancel";
</script>

<script lang="ts">
  import { leave } from "./motion.js";
  import { dialog as dialogBox } from "./overlays.js";
  import { onMount } from "svelte";

  interface Props {
    fileName: string;
    /** What happens next, e.g. "open another file" or "close Studio". */
    action: string;
    onChoose: (choice: UnsavedChoice) => void;
  }

  let { fileName, action, onChoose }: Props = $props();
  let saveBtn = $state<HTMLButtonElement | undefined>(undefined);
  let dialog = $state<HTMLElement | undefined>(undefined);

  onMount(() => saveBtn?.focus());

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      e.preventDefault();
      onChoose("cancel");
    } else if (e.key === "Tab" && dialog) {
      // Keep focus inside the dialog.
      const items = [...dialog.querySelectorAll<HTMLElement>("button")];
      const i = items.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : (i + 1) % items.length;
      e.preventDefault();
      items[next]?.focus();
    }
  }
</script>

<div class="modal-backdrop" role="presentation" out:leave|global onclick={(e) => e.target === e.currentTarget && onChoose("cancel")}>
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    class="modal unsaved-dialog"
    role="alertdialog"
    tabindex="-1"
    aria-modal="true"
    aria-labelledby="unsaved-title" use:dialogBox={{ onClose: () => onChoose("cancel") }}
    aria-describedby="unsaved-text"
    bind:this={dialog}
    onkeydown={onKeydown}
  >
    <h3 id="unsaved-title">Save changes to {fileName}?</h3>
    <p id="unsaved-text" class="muted">You have unsaved changes. If you {action} without saving, they are lost.</p>
    <div class="actions">
      <button onclick={() => onChoose("cancel")}>Cancel</button>
      <button onclick={() => onChoose("discard")}>Don't save</button>
      <button class="primary" bind:this={saveBtn} onclick={() => onChoose("save")}>Save</button>
    </div>
  </div>
</div>
