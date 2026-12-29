<script lang="ts" module>
  /** What to do with unsaved changes before opening another file or closing (A-32). */
  export type UnsavedChoice = "save" | "discard" | "cancel";
</script>

<script lang="ts">
  import { tr } from "../i18n/index.js";
  import Modal from "./Modal.svelte";
  import { onMount } from "svelte";

  interface Props {
    fileName: string;
    /** What happens next, e.g. "open another file" or "close Studio". */
    action: string;
    onChoose: (choice: UnsavedChoice) => void;
  }

  let { fileName, action, onChoose }: Props = $props();
  let saveBtn = $state<HTMLButtonElement | undefined>(undefined);

  onMount(() => saveBtn?.focus());
</script>

<Modal
  title={tr("Save changes to {1}?", fileName)}
  kind="unsaved-dialog"
  role="alertdialog"
  describedBy="unsaved-text"
  onClose={() => onChoose("cancel")}
>
  <p id="unsaved-text" class="muted">{tr("You have unsaved changes. If you {1} without saving, they are lost.", action)}</p>
  <div class="actions">
    <button type="button" onclick={() => onChoose("cancel")}>{tr("Cancel")}</button>
    <button type="button" class="danger-subtle" onclick={() => onChoose("discard")}>{tr("Discard changes")}</button>
    <button type="button" class="primary" bind:this={saveBtn} onclick={() => onChoose("save")}>{tr("Save changes")}</button>
  </div>
</Modal>
