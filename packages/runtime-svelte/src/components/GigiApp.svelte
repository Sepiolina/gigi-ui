<script lang="ts">
  import type { GigiRuntime, ToastMessage } from "@gigiui/runtime-core";
  import { FileDropZoneRegistry } from "../drop-hit-test.js";
  import ToastStack from "./ToastStack.svelte";
  import WidgetRenderer from "./WidgetRenderer.svelte";
  import "../themes.css";

  interface Props {
    runtime: GigiRuntime;
    /** Optional trust badge enforced by Station chrome (`DevUnsigned` cannot be hidden by app code). */
    trustLevel?: "verified" | "dev_unsigned";
    /** Optional design-mode flag for Studio Canvas (disables interactive handler triggers). */
    designMode?: boolean;
    /** Optional OS drop hit-test registry shared with Tauri window drop events. */
    dropRegistry?: FileDropZoneRegistry;
  }

  let {
    runtime,
    trustLevel = "verified",
    designMode = false,
    dropRegistry = new FileDropZoneRegistry(),
  }: Props = $props();

  let rev = $state(0);
  let toasts = $state<ToastMessage[]>([]);

  $effect(() => {
    const rt = runtime;
    toasts = [...rt.toasts];
    const unsubFlush = rt.onFlush(() => {
      rev += 1;
    });
    const unsubToast = rt.onToast((msg) => {
      toasts = [...toasts, msg];
    });
    return () => {
      unsubFlush();
      unsubToast();
    };
  });

  let stationDef = $derived.by(() => {
    void rev;
    return runtime.getCurrentStationDef();
  });

  let theme = $derived(runtime.ir.app.theme ?? "industrial-dark");

  function dismissToast(id: number) {
    toasts = toasts.filter((t) => t.id !== id);
  }
</script>

<div class="gigi-root" data-gigi-theme={theme} data-station={stationDef?.name ?? ""}>
  {#if trustLevel === "dev_unsigned"}
    <div class="gigi-trust-pill" role="status" data-testid="trust-pill">
      <span aria-hidden="true">⚠</span>
      <span>UNSIGNED DEV PACKAGE</span>
    </div>
  {/if}

  {#if stationDef}
    <main>
      {#each stationDef.layout as rootWidget (rootWidget.id)}
        <WidgetRenderer widget={rootWidget} {runtime} {rev} {designMode} {dropRegistry} />
      {/each}
    </main>
  {/if}

  <ToastStack {toasts} onDismiss={dismissToast} />
</div>
