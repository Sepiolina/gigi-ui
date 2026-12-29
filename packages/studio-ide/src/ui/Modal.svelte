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
    box?: HTMLElement | undefined;
    onKeydown?: (e: KeyboardEvent) => void;
    header?: Snippet<[string]>;
    headerNote?: Snippet;
    onClose: () => void;
    children: Snippet;
  }

  let {
    title,
    kind = "",
    role = "dialog",
    describedBy,
    closable = true,
    backdropClose = true,
    box = $bindable(undefined),
    onKeydown: onExtraKeydown,
    header,
    headerNote,
    onClose,
    children,
  }: Props = $props();
  const uid = $props.id();
  const titleId = `${uid}-title`;
  const FOCUSABLE = "a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])";

  onMount(() => {
    const before = document.activeElement as HTMLElement | null;
    if (!box?.contains(document.activeElement)) {
      (box?.querySelector<HTMLElement>("input:not([disabled]), select, textarea") ?? box?.querySelector<HTMLElement>('button:not([disabled]):not(.modal-close), a[href]') ?? box?.querySelector<HTMLElement>(FOCUSABLE) ?? box)?.focus();
    }
    return () => before?.isConnected && before.focus();
  });

  function onKeydown(e: KeyboardEvent): void {
    onExtraKeydown?.(e);
    if (e.defaultPrevented) {
      e.stopPropagation();
      return;
    }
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
  <div class="modal connect {kind}" {role} tabindex="-1" aria-modal="true" aria-labelledby={titleId} aria-describedby={describedBy} use:dialog={{ onClose: onClose }} bind:this={box} onkeydown={onKeydown}>
    <div class="modal-head">
      {#if header}
        {@render header(titleId)}
      {:else}
        <h3 id={titleId}>{title}</h3>
      {/if}
      {#if headerNote}<div class="modal-head-note">{@render headerNote()}</div>{/if}
      {#if closable}
        <button type="button" class="icon-btn modal-close" aria-label={tr("Dismiss dialog")} title={tr("Close")} onclick={onClose}><Icon name="close" size={14} /></button>
      {/if}
    </div>
    {@render children()}
  </div>
</div>
