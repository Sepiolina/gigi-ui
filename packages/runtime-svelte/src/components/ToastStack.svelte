<script lang="ts">
  import type { ToastMessage } from "@gigiui/runtime-core";

  interface Props {
    toasts: readonly ToastMessage[];
    onDismiss: (id: number) => void;
  }

  let { toasts, onDismiss }: Props = $props();

  // RFC-001 §10.8: max 3 visible toasts, icon + color severity (not color alone).
  let visibleToasts = $derived(toasts.slice(-3));

  function iconFor(severity: ToastMessage["severity"]): string {
    switch (severity) {
      case "success":
        return "✓";
      case "warn":
        return "⚠";
      case "error":
        return "✕";
      default:
        return "ℹ";
    }
  }
</script>

{#if visibleToasts.length > 0}
  <div class="gigi-toast-stack" role="region" aria-label="Notifications">
    {#each visibleToasts as toast (toast.id)}
      <div
        class="gigi-toast"
        data-severity={toast.severity}
        role={toast.severity === "error" ? "alert" : "status"}
      >
        <span aria-hidden="true">{iconFor(toast.severity)}</span>
        <span>{toast.text}</span>
        <button
          type="button"
          class="gigi-toast-dismiss"
          aria-label="Dismiss notification"
          onclick={() => onDismiss(toast.id)}
        >
          ×
        </button>
      </div>
    {/each}
  </div>
{/if}
