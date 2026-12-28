<script lang="ts">
  import { untrack } from "svelte";
  import type {
    BootError,
    BootInfo,
    HostBridge,
    OsDropEvent,
    PackageInfo,
    PkgUpdate,
    WindowFrame,
    WindowState,
  } from "@gembarq/host-bridge";
  import { UNKNOWN_WINDOW } from "@gembarq/host-bridge";
  import type { IrApp } from "@gembarq/ir-types";
  import { GembarqRuntime, parseLogLevels, type BuiltinText } from "@gembarq/runtime-core";
  import { DomKeyEventSource, FileDropZoneRegistry, windowDrag } from "@gembarq/runtime-svelte";
  import { GembarqApp, WindowButtons } from "@gembarq/runtime-svelte/svelte";
  import {
    ConfigValueError,
    SafePointGate,
    barColors,
    coerceConfig,
    describeBootError,
    installInstancerKeyGuards,
    routeOsDrop,
    usesKey,
  } from "./shell.js";

  /** The Instancer-specific calls on top of `HostBridge` (implemented by `TauriHost`). */
  export interface InstancerHostApi extends HostBridge {
    readonly inflightRequests: number;
    boot(): Promise<{ ok: true; info: BootInfo } | { ok: false; error: BootError }>;
    pkgStatus(onUpdate: (u: PkgUpdate) => void): Promise<PackageInfo>;
    pkgApply(): Promise<void>;
    onOsDrop(handler: (drop: OsDropEvent) => void): Promise<void>;
  }

  interface Props {
    host: InstancerHostApi;
    /** Idle time before a pending package update is applied (D-21). */
    reloadIdleMs?: number;
    /** The desktop window: it has no title bar of its own, so this page draws one (A-55). */
    frame?: WindowFrame | undefined;
  }

  let { host, reloadIdleMs = 30_000, frame }: Props = $props();

  type View =
    | { kind: "booting" }
    | { kind: "error"; error: BootError }
    | { kind: "running"; info: BootInfo; runtime: GembarqRuntime };

  let view = $state<View>({ kind: "booting" });
  let pendingUpdate = $state<string | null>(null);
  let cached = $state(false);
  /** The language of the app (A-68), for the texts around it. */
  let language = $state("en");
  /** What an operator picked, which an update of the package must not undo. */
  let picked: string | undefined;
  const say = (text: BuiltinText, ...values: string[]): string => {
    void language;
    // Before an app runs there is no language yet, and administrators read these screens.
    return view.kind === "running" ? view.runtime.say(text, ...values) : text;
  };
  let win = $state.raw<WindowState>(UNKNOWN_WINDOW);
  $effect(() => frame?.watch((s) => (win = s)));
  /** Kiosk mode fills the screen: there is no window to move or close. */
  const kiosk = $derived(view.kind === "running" && view.info.kiosk);
  /** The whole screen without borders (A-80): the title bar comes when the pointer touches the top edge. */
  const borderless = $derived(frame !== undefined && win.fullscreen && view.kind === "running" && !kiosk);
  let atTop = $state(false);
  const framed = $derived(frame !== undefined && !kiosk && (!win.fullscreen || (borderless && atTop)));

  function onPointerMove(e: PointerEvent): void {
    if (e.clientY <= 1) atTop = true;
    else if (e.clientY > 44) atTop = false;
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (e.key !== "F11" || view.kind !== "running" || kiosk) return;
    // An app that uses the key itself keeps it.
    if (usesKey(view.info.ir as IrApp, "F11")) return;
    e.preventDefault();
    atTop = false;
    if (!e.repeat) frame?.setFullscreen(!win.fullscreen);
  }
  const look = $derived(view.kind === "running" ? barColors((view.info.ir as IrApp).app.theme) : barColors(null));
  const dropRegistry = new FileDropZoneRegistry();
  const gate = new SafePointGate(untrack(() => reloadIdleMs));

  async function start(): Promise<void> {
    view = { kind: "booting" };
    const res = await host.boot();
    if (!res.ok) {
      view = { kind: "error", error: res.error };
      host.log("error", { category: "screen", msg: `Boot failed (${res.error.stage}): ${res.error.message}`, stage: res.error.stage });
      return;
    }
    const ir = res.info.ir as IrApp;
    let config;
    try {
      config = coerceConfig(ir, res.info.configView);
    } catch (e) {
      const message = e instanceof ConfigValueError ? e.message : String(e);
      view = { kind: "error", error: { stage: "config", message, instancerId: res.info.instancerId } };
      return;
    }
    const runtime = new GembarqRuntime({
      ir,
      host,
      config,
      keySource: new DomKeyEventSource(),
      logLevels: parseLogLevels(res.info.logLevels),
      ...(res.info.language !== undefined ? { language: res.info.language } : {}),
    });
    if (picked !== undefined) runtime.setLanguage(picked);
    const first = (language = runtime.language);
    runtime.onFlush(() => {
      if (runtime.language !== first) picked = runtime.language;
      else if (picked !== undefined) picked = first;
      language = runtime.language;
    });
    runtime.start();
    view = { kind: "running", info: res.info, runtime };
    cached = res.info.package.cacheReason !== undefined;
    host
      .pkgStatus((u) => {
        if (u.kind === "update_available") {
          pendingUpdate = `${u.version} (#${u.sequence})`;
          if (view.kind === "running") {
            gate.markPending({
              isBusy: view.runtime.isBusy,
              inflightRequests: host.inflightRequests,
              stationId: view.runtime.currentStationId,
            });
          }
        } else {
          host.log("warn", { category: "screen", msg: `Package update rejected: ${u.message}` });
        }
      })
      .catch(() => undefined);
  }

  async function applyUpdate(): Promise<void> {
    if (view.kind !== "running") return;
    view.runtime.dispose();
    gate.reset();
    pendingUpdate = null;
    await host.pkgApply();
    await start();
  }

  $effect(() => {
    const offKeys = installInstancerKeyGuards(document);
    const onInput = () => gate.noteInput();
    document.addEventListener("keydown", onInput, { capture: true });
    document.addEventListener("pointerdown", onInput, { capture: true });
    host
      .onOsDrop((drop) => {
        routeOsDrop(dropRegistry, drop, window.devicePixelRatio || 1);
      })
      .catch(() => undefined);
    const timer = setInterval(() => {
      if (view.kind !== "running" || !gate.pending) return;
      const activity = {
        isBusy: view.runtime.isBusy,
        inflightRequests: host.inflightRequests,
        stationId: view.runtime.currentStationId,
      };
      if (gate.isSafe(activity)) void applyUpdate();
    }, 1000);
    void start();
    return () => {
      offKeys();
      document.removeEventListener("keydown", onInput, { capture: true });
      document.removeEventListener("pointerdown", onInput, { capture: true });
      clearInterval(timer);
      if (view.kind === "running") view.runtime.dispose();
    };
  });
</script>

<svelte:window onkeydown={onKeyDown} onpointermove={borderless ? onPointerMove : undefined} />

<div class="instancer-window" class:edged={framed && frame?.edge === "page" && !win.maximized && !win.fullscreen} style={look}>
  {#if framed && frame}
    <header class="title-bar" class:over={borderless} class:away={!win.focused} use:windowDrag={{ frame }}>
      <span class="mark" aria-hidden="true">G</span>
      {#if view.kind === "running"}
        <span class="app-name">{(view.info.ir as IrApp).app.name}</span>
        <span class="app-version">{(view.info.ir as IrApp).app.version}</span>
        <span class="pc" title={view.info.logFolder === undefined ? say("This PC") : `${say("This PC")}\n${say("Log files: {1}", view.info.logFolder)}`}>{view.info.instancerId}</span>
      {:else}
        <span class="app-name">Gembarq Instancer</span>
      {/if}
      <WindowButtons {frame} state={win} {say} />
    </header>
  {/if}
  <!-- The app stays inside this box, its popups too: it can never cover the title bar. -->
  <div class="view">
    <div class="scroll" data-gembarq-window>
      {#if view.kind === "booting"}
        <div class="instancer-screen" data-testid="booting">
          <div class="spinner" aria-hidden="true"></div>
          <p>Starting Gembarq Instancer…</p>
        </div>
      {:else if view.kind === "error"}
        {@const d = describeBootError(view.error)}
        <div class="instancer-screen error" role="alert" data-testid="boot-error">
          <h1>⚠ {d.title}</h1>
          <p class="message">{view.error.message}</p>
          <p>{d.hint}</p>
          <dl>
            {#if view.error.instancerId}<dt>PC</dt><dd>{view.error.instancerId}</dd>{/if}
            {#if view.error.configPath}<dt>Configuration</dt><dd>{view.error.configPath}</dd>{/if}
            {#if view.error.logFolder}<dt>Log files</dt><dd>{view.error.logFolder}</dd>{/if}
            {#if view.error.logProblem}<dt>Log problem</dt><dd>{view.error.logProblem}</dd>{/if}
            <dt>Stage</dt><dd>{view.error.stage}</dd>
          </dl>
          <button type="button" onclick={() => void start()}>Retry</button>
        </div>
      {:else}
        <GembarqApp
          runtime={view.runtime}
          trustLevel={view.info.trust.level === "dev_unsigned" ? "dev_unsigned" : "verified"}
          {dropRegistry}
          zoom={view.info.zoom / 100}
        />
        {#if cached || pendingUpdate}
          <div class="instancer-bar" role="status" data-testid="instancer-bar">
            {#if cached}<span>{say("Package source unreachable: running the last cached package.")}</span>{/if}
            {#if pendingUpdate}<span>{say("Update {1} will be applied when the app is idle.", pendingUpdate)}</span>{/if}
          </div>
        {/if}
      {/if}
    </div>
  </div>
</div>

<style>
  :global(html, body) {
    margin: 0;
    height: 100%;
    background: #0f172a;
    color: #e2e8f0;
    font-family: "Noto Sans Thai", "Noto Sans", "Segoe UI", system-ui, sans-serif;
  }
  .instancer-window {
    display: flex;
    flex-direction: column;
    height: 100vh;
  }
  .instancer-window.edged::after {
    content: "";
    position: fixed;
    inset: 0;
    z-index: 2000;
    border: 1px solid var(--bar-line);
    pointer-events: none;
  }
  .title-bar {
    flex: none;
    display: flex;
    align-items: center;
    gap: 10px;
    height: 36px;
    padding-left: 12px;
    background: var(--bar-bg);
    color: var(--bar-text);
    border-bottom: 1px solid var(--bar-line);
    font-size: 13px;
    user-select: none;
    -webkit-user-select: none;
  }
  /* Over the app, so that nothing moves when it comes and goes. */
  .title-bar.over {
    position: fixed;
    inset: 0 0 auto;
    z-index: 2001;
    box-shadow: 0 6px 20px rgb(0 0 0 / 0.35);
    animation: come-down 160ms ease-out;
  }
  @keyframes come-down {
    from {
      transform: translateY(-100%);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .title-bar.over {
      animation: none;
    }
  }
  .title-bar > span {
    transition: opacity 160ms ease-out;
  }
  .title-bar.away > span {
    opacity: 0.55;
  }
  .mark {
    display: grid;
    place-items: center;
    width: 20px;
    height: 20px;
    border-radius: 6px;
    background: var(--bar-accent);
    color: var(--bar-accent-text);
    font-size: 11px;
    font-weight: 800;
  }
  .app-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 650;
  }
  .app-version,
  .pc {
    white-space: nowrap;
    font-size: 12px;
    color: var(--bar-muted);
  }
  .pc {
    margin-left: auto;
    padding: 2px 10px;
    border: 1px solid var(--bar-line);
    border-radius: 999px;
  }
  .title-bar :global(.window-buttons) {
    margin-left: 4px;
  }
  .title-bar .app-name:nth-last-child(2) {
    margin-right: auto;
  }
  .view {
    flex: 1;
    min-height: 0;
    background: var(--bar-page);
    color: var(--bar-text);
    /* Makes it the frame of reference for `position: fixed` inside. */
    transform: translateZ(0);
  }
  .scroll {
    height: 100%;
    overflow: auto;
  }
  .instancer-screen {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    min-height: 100%;
    gap: 12px;
    padding: 32px;
    box-sizing: border-box;
    text-align: center;
  }
  .error h1 {
    color: #fca5a5;
    font-size: 1.6rem;
    margin: 0;
  }
  .message {
    font-family: ui-monospace, "Cascadia Mono", monospace;
    background: var(--bar-raised);
    border: 1px solid var(--bar-line);
    border-radius: 8px;
    padding: 12px 16px;
    max-width: 900px;
    white-space: pre-wrap;
    text-align: left;
  }
  dl {
    display: grid;
    grid-template-columns: auto auto;
    gap: 4px 12px;
    color: var(--bar-muted);
  }
  dt {
    text-align: right;
  }
  dd {
    margin: 0;
    text-align: left;
  }
  button {
    font: inherit;
    font-weight: 600;
    padding: 9px 26px;
    background: var(--bar-accent);
    color: var(--bar-accent-text);
    border: none;
    border-radius: 8px;
    cursor: pointer;
  }
  .spinner {
    width: 40px;
    height: 40px;
    border: 3px solid var(--bar-line);
    border-top-color: var(--bar-accent);
    border-radius: 50%;
    animation: spin 1s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  .instancer-bar {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    display: flex;
    gap: 16px;
    padding: 6px 12px;
    background: #78350f;
    color: #fef3c7;
    font-size: 0.85rem;
  }
</style>
