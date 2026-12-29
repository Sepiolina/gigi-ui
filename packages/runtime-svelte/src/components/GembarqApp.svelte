<script lang="ts">
  import { BUILTIN_DESCRIPTORS } from "@gembarq/ir-types";
  import type { AlertView, GembarqRuntime, ToastMessage } from "@gembarq/runtime-core";
  import { FileDropZoneRegistry } from "../drop-hit-test.js";
  import { provideScale, watchScale } from "../scale.js";
  import { appLookStyle } from "../own-look.js";
  import { asText, speaker } from "../widget-utils.js";
  import AlertDialog from "./AlertDialog.svelte";
  import PopupDialog from "./PopupDialog.svelte";
  import ToastStack from "./ToastStack.svelte";
  import WidgetIcon from "./WidgetIcon.svelte";
  import WidgetRenderer from "./WidgetRenderer.svelte";
  import "../themes.css";

  interface Props {
    runtime: GembarqRuntime;
    /** Optional trust badge enforced by Instancer chrome (`DevUnsigned` cannot be hidden by app code). */
    trustLevel?: "verified" | "dev_unsigned";
    /** Optional design-mode flag for Studio Canvas (disables interactive handler triggers). */
    designMode?: boolean;
    /** Optional OS drop hit-test registry shared with Tauri window drop events. */
    dropRegistry?: FileDropZoneRegistry;
    /** Draws the app this much larger or smaller than the screen alone asks for (A-58). */
    zoom?: number;
  }

  let {
    runtime,
    trustLevel = "verified",
    designMode = false,
    dropRegistry = new FileDropZoneRegistry(),
    zoom = 1,
  }: Props = $props();

  let rootEl = $state<HTMLElement | undefined>(undefined);
  let screen = $state(1);
  let windowHeight = $state(0);
  const scale = $derived(Math.round(screen * zoom * 100) / 100);
  provideScale(() => scale);
  $effect.pre(() => (rootEl ? watchScale(rootEl, (s, height) => ([screen, windowHeight] = [s, height])) : undefined));

  let rev = $state(0);
  const say = speaker(() => runtime, () => rev);
  let toasts = $state<ToastMessage[]>([]);
  // A popup (A-54). The view is replaced on every change, so it needs no deep reactivity.
  let alert = $state.raw<AlertView | null>(null);
  let waiting = $state(0);

  $effect(() => {
    const rt = runtime;
    toasts = [...rt.toasts];
    const unsubFlush = rt.onFlush(() => {
      rev += 1;
    });
    const unsubToast = rt.onToast((msg) => {
      toasts = [...toasts, msg];
    });
    const readAlert = (): void => {
      alert = rt.alert;
      waiting = rt.alertsWaiting;
    };
    readAlert();
    const unsubAlert = rt.onAlert(readAlert);
    return () => {
      unsubFlush();
      unsubToast();
      unsubAlert();
    };
  });

  let stationDef = $derived.by(() => {
    void rev;
    return runtime.getCurrentStationDef();
  });

  /**
   * A screen that is one column with `justify` is as tall as the window, so that "center" is the
   * middle of the screen on every one (A-78). Other screens are as tall as what is on them.
   */
  let tall = $derived.by(() => {
    void rev;
    const [root, more] = (stationDef?.layout ?? []).filter((w) => w.kind !== "Popup");
    if (!root || more || root.kind !== "Flex") return false;
    const text = (prop: string): string => (root.props[prop] ? asText(runtime.evalPureExpr(root.props[prop])) : "");
    return text("direction").startsWith("column") && text("justify") !== "";
  });

  /** While it is designed, popups stand below the screen: what is above them is the screen itself. */
  let designed = $derived(designMode ? (stationDef?.layout ?? []).filter((w) => w.kind === "Popup") : []);

  /** The app's own popups that are open, the one in front last (A-81). */
  let popups = $derived((void rev, designMode ? [] : runtime.popups));

  /** For screen readers, and for the shapes of letters that languages share. */
  let language = $derived.by(() => {
    void rev;
    return runtime.language;
  });

  let theme = $derived(runtime.ir.app.theme ?? "industrial-dark");
  /** Shapes and lettering of the theme (A-59); a name this version does not know gets the standard ones. */
  let look = $derived(BUILTIN_DESCRIPTORS.themes.find((t) => t.id === theme)?.style ?? "standard");

  /** Main colour and corners of the app's own (A-70). */
  let own = $derived(appLookStyle(runtime.ir.app));

  function dismissToast(id: number) {
    toasts = toasts.filter((t) => t.id !== id);
  }
</script>

<div class="gembarq-root" lang={language} bind:this={rootEl} style={own || undefined} style:--gembarq-scale={scale} data-gembarq-theme={theme} data-gembarq-style={look} data-station={stationDef?.name ?? ""} data-tall={tall || undefined}>
  {#if trustLevel === "dev_unsigned"}
    <div class="gembarq-trust-pill" role="status" data-testid="trust-pill">
      <WidgetIcon name="alert" />
      <span>{say("UNSIGNED DEV PACKAGE")}</span>
    </div>
  {/if}

  {#if stationDef}
    <main inert={alert !== null || popups.length > 0}>
      {#if designed.length > 0}
        <div class="gembarq-designed" style:min-height="{windowHeight}px">
          {#each stationDef.layout.filter((w) => w.kind !== "Popup") as rootWidget (rootWidget.id)}
            <WidgetRenderer widget={rootWidget} {runtime} {rev} {designMode} {dropRegistry} />
          {/each}
        </div>
        {#each designed as popup (popup.id)}
          <WidgetRenderer widget={popup} {runtime} {rev} {designMode} {dropRegistry} />
        {/each}
      {:else}
        {#each stationDef.layout as rootWidget (rootWidget.id)}
          <WidgetRenderer widget={rootWidget} {runtime} {rev} {designMode} {dropRegistry} />
        {/each}
      {/if}
    </main>
  {/if}

  {#each popups as popup, i (`${runtime.currentEpoch}:${popup.id}`)}
    <PopupDialog widget={popup} {runtime} {rev} {say} {dropRegistry} covered={alert !== null || i < popups.length - 1} />
  {/each}

  {#if alert}
    {#key alert.id}
      <AlertDialog
        {alert}
        {waiting}
        {say}
        onPress={(id, i) => runtime.pressAlert(id, i)}
        onDismiss={(id) => runtime.dismissAlert(id)}
        onHold={(id, down) => runtime.holdAlert(id, down)}
        onCode={(id, code) => runtime.tryAlertCode(id, code)}
      />
    {/key}
  {/if}

  <ToastStack {toasts} {say} onDismiss={dismissToast} />
</div>
