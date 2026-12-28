<script lang="ts">
  import { tr } from "../i18n/index.js";
  import { leave } from "./motion.js";
  import { dialog as dialogBox } from "./overlays.js";
  import { onMount } from "svelte";
  import { SCREEN_TEMPLATES, type ScreenTemplate } from "../model/templates.js";
  import Icon, { type IconName } from "./Icon.svelte";

  interface Props {
    onPick: (t: ScreenTemplate) => void;
    onClose: () => void;
  }

  let { onPick, onClose }: Props = $props();
  const uid = $props.id();
  let dialog = $state<HTMLElement | undefined>(undefined);

  onMount(() => dialog?.querySelector<HTMLElement>(".template-card")?.focus());

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "Tab" && dialog) {
      const items = [...dialog.querySelectorAll<HTMLElement>("button")];
      const i = items.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : (i + 1) % items.length;
      e.preventDefault();
      items[next]?.focus();
    }
  }

  const ICONS: Record<ScreenTemplate["id"], IconName> = {
    counter: "press",
    save_units: "disk",
    sign_in: "keyboard",
    scan_confirm: "scan",
    list_detail: "layout",
    log_files: "folder",
  };
</script>

<div class="modal-backdrop" role="presentation" out:leave|global onclick={(e) => e.target === e.currentTarget && onClose()}>
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div class="modal screen-templates" role="dialog" tabindex="-1" aria-modal="true" aria-labelledby="{uid}-title" use:dialogBox={{ onClose: onClose }} bind:this={dialog} onkeydown={onKeydown}>
    <h3 id="{uid}-title">{tr("Add a screen")}</h3>
    <p class="muted">{tr("A working station with its fields, layout and events. Change anything afterwards; Undo removes it.")}</p>
    <ul class="template-list">
      {#each SCREEN_TEMPLATES as t (t.id)}
        <li>
          <button class="template-card" onclick={() => onPick(t)}>
            <span class="template-icon" aria-hidden="true"><Icon name={ICONS[t.id]} size={20} /></span>
            <span class="template-text"><b>{t.title}</b><small>{t.blurb}</small></span>
          </button>
        </li>
      {/each}
    </ul>
    <div class="actions">
      <button onclick={onClose}>{tr("Cancel")}</button>
    </div>
  </div>
</div>
