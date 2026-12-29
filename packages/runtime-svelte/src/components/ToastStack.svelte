<script lang="ts">
  import type { ToastMessage } from "@gembarq/runtime-core";

  import type { Say } from "../widget-utils.js";
  import WidgetIcon from "./WidgetIcon.svelte";

  interface Props {
    toasts: readonly ToastMessage[];
    say: Say;
    onDismiss: (id: number) => void;
  }

  let { toasts, say, onDismiss }: Props = $props();

  // RFC-001 §10.8: max 3 visible toasts, icon + color severity (not color alone).
  let visibleToasts = $derived(toasts.slice(-3));

  function iconFor(severity: ToastMessage["severity"]): string {
    switch (severity) {
      case "success":
        return "check";
      case "warn":
        return "alert";
      case "error":
        return "cross";
      default:
        return "info";
    }
  }
</script>

{#if visibleToasts.length > 0}
  <div class="gembarq-toast-stack" role="region" aria-label={say("Notifications")}>
    {#each visibleToasts as toast (toast.id)}
      <div
        class="gembarq-toast"
        data-severity={toast.severity}
        role={toast.severity === "error" ? "alert" : "status"}
      >
        <WidgetIcon name={iconFor(toast.severity)} />
        <span>{toast.text}</span>
        <button
          type="button"
          class="gembarq-toast-dismiss"
          aria-label={say("Dismiss notification")}
          onclick={() => onDismiss(toast.id)}
        >
          <WidgetIcon name="cross" />
        </button>
      </div>
    {/each}
  </div>
{/if}
