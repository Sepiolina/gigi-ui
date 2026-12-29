<script lang="ts">
  import { tr } from "../i18n/index.js";
  import Modal from "./Modal.svelte";
  import { onMount } from "svelte";
  import { SCREEN_TEMPLATES, type ScreenTemplate } from "../model/templates.js";
  import Icon, { type IconName } from "./Icon.svelte";

  interface Props {
    onPick: (t: ScreenTemplate) => void;
    onClose: () => void;
  }

  let { onPick, onClose }: Props = $props();
  let dialog = $state<HTMLElement | undefined>(undefined);

  onMount(() => dialog?.querySelector<HTMLElement>(".template-card")?.focus());

  const ICONS: Record<ScreenTemplate["id"], IconName> = {
    counter: "press",
    save_units: "disk",
    sign_in: "keyboard",
    scan_confirm: "scan",
    list_detail: "layout",
    log_files: "folder",
  };
</script>

<Modal title={tr("Add a screen")} kind="screen-templates" bind:box={dialog} {onClose}>
  <p class="muted">{tr("A working station with its fields, layout and events. Change anything afterwards; Undo removes it.")}</p>
  <ul class="template-list">
    {#each SCREEN_TEMPLATES as t (t.id)}
      <li>
        <button type="button" class="template-card" onclick={() => onPick(t)}>
          <span class="template-icon" aria-hidden="true"><Icon name={ICONS[t.id]} size={20} /></span>
          <span class="template-text"><b>{t.title}</b><small>{t.blurb}</small></span>
        </button>
      </li>
    {/each}
  </ul>
  <div class="actions">
    <button type="button" onclick={onClose}>{tr("Cancel")}</button>
  </div>
</Modal>
