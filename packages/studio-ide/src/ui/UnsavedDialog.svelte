<script lang="ts" module>
  /** What to do with unsaved changes before opening another file or closing (A-32). */
  export type UnsavedChoice = "save" | "discard" | "cancel";
</script>

<script lang="ts">
  import { tr } from "../i18n/index.js";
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
    <h3 id="unsaved-title">{tr("Save changes to {1}?", fileName)}</h3>
    <p id="unsaved-text" class="muted">{tr("You have unsaved changes. If you {1} without saving, they are lost.", action)}</p>
    <div class="actions">
      <button type="button" onclick={() => onChoose("cancel")}>{tr("Cancel")}</button>
      <button type="button" class="danger-subtle" onclick={() => onChoose("discard")}>{tr("Don't save")}</button>
      <button type="button" class="primary" bind:this={saveBtn} onclick={() => onChoose("save")}>{tr("Save")}</button>
    </div>
  </div>
</div>
