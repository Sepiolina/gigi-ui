<script lang="ts">
  import { tr } from "../i18n/index.js";
  import Icon from "./Icon.svelte";
  import { leave } from "./motion.js";
  import { dialog } from "./overlays.js";
  import { onMount, type Snippet } from "svelte";

  /** A dialog that keeps the keyboard inside it; Escape closes it. */
  interface Props {
    title: string;
    /** Extra class for its width. */
    kind?: string;
    role?: "dialog" | "alertdialog";
    describedBy?: string;
    closable?: boolean;
    backdropClose?: boolean;
    onClose: () => void;
    children: Snippet;
  }

  let { title, kind = "", role = "dialog", describedBy, closable = true, backdropClose = true, onClose, children }: Props = $props();
  const uid = $props.id();
  let box = $state<HTMLElement | undefined>(undefined);
  const FOCUSABLE = "a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])";

  onMount(() => {
    const before = document.activeElement as HTMLElement | null;
    (box?.querySelector<HTMLElement>("input:not([disabled]), select, textarea") ?? box?.querySelector<HTMLElement>('button:not([disabled]):not(.modal-close), a[href]') ?? box?.querySelector<HTMLElement>(FOCUSABLE) ?? box)?.focus();
    return () => before?.isConnected && before.focus();
  });

  function onKeydown(e: KeyboardEvent): void {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "Tab" && box) {
      const items = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const i = items.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey ? i <= 0 : i === items.length - 1) {
        e.preventDefault();
        items[e.shiftKey ? items.length - 1 : 0]?.focus();
      }
    }
  }
</script>

<div class="modal-backdrop" role="presentation" out:leave|global onclick={(e) => backdropClose && e.target === e.currentTarget && onClose()}>
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div class="modal connect {kind}" {role} tabindex="-1" aria-modal="true" aria-labelledby="{uid}-title" aria-describedby={describedBy} use:dialog={{ onClose: onClose }} bind:this={box} onkeydown={onKeydown}>
    <div class="modal-head">
      <h3 id="{uid}-title">{title}</h3>
      {#if closable}
        <button type="button" class="icon-btn modal-close" aria-label={tr("Dismiss dialog")} title={tr("Close")} onclick={onClose}><Icon name="close" size={14} /></button>
      {/if}
    </div>
    {@render children()}
  </div>
</div>
