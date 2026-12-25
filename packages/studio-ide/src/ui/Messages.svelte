<script lang="ts">
  /**
   * What Studio has to say (A-63): cards that float over the work, so nothing under them moves.
   * Questions and errors stay until answered; good news leaves by itself.
   */
  import { tr } from "../i18n/index.js";
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";
  import { stayMs, type Message } from "./messages.js";
  import { rise } from "./motion.js";

  interface Props {
    notice: Message | null;
    /** The text cannot be read, so the visual panes are locked. */
    locked: boolean;
    /** Where the first error is; absent when that is not known. */
    errorLine: number | null;
    /** Height of an open panel at the bottom: the cards stay above it, off the code being typed. */
    above: number;
    onGoToError: () => void;
    onDismiss: () => void;
    /** Questions about the file: changed on disk, unsaved changes kept. */
    children?: Snippet;
  }

  let { notice, locked, errorLine, above, onGoToError, onDismiss, children }: Props = $props();

  // Half-typed code is wrong for a moment at every word. Only a mistake that stays is worth saying.
  const LOCK_WAIT_MS = 700;
  let lockShown = $state(false);
  $effect(() => {
    if (!locked) {
      lockShown = false;
      return;
    }
    const t = setTimeout(() => (lockShown = true), LOCK_WAIT_MS);
    return () => clearTimeout(t);
  });

  let held = $state(false);
  $effect(() => {
    if (notice?.kind !== "info" || held) return;
    const t = setTimeout(onDismiss, stayMs(notice.text));
    return () => clearTimeout(t);
  });
</script>

<div class="messages" style:--above="{above}px">
  {@render children?.()}
  {#if lockShown}
    <div class="message danger" role="status" transition:rise>
      <Icon name="error" />
      <span class="message-text">{tr("Text has errors — fix to resume visual editing.")}</span>
      {#if errorLine !== null}<button class="btn small" onclick={onGoToError}>{tr("Go to line {1}", errorLine)}</button>{/if}
    </div>
  {/if}
  {#if notice}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="message {notice.kind === 'error' ? 'danger' : 'info'}"
      role={notice.kind === "error" ? "alert" : "status"}
      transition:rise
      onpointerenter={() => (held = true)}
      onpointerleave={() => (held = false)}
    >
      <Icon name={notice.kind === "error" ? "error" : "check"} />
      <span class="message-text">{notice.text}</span>
      {#if notice.undo}<button class="btn small" onclick={() => (notice?.undo?.(), onDismiss())}>{tr("Undo")}</button>{/if}
      <button class="icon-btn small" aria-label={tr("Dismiss")} title={tr("Dismiss")} onclick={onDismiss}><Icon name="close" size={14} /></button>
    </div>
  {/if}
</div>
