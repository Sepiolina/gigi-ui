<script lang="ts">
  import type {
    BootError,
    BootInfo,
    HostBridge,
    OsDropEvent,
    PackageInfo,
    PkgUpdate,
  } from "@gembarq/host-bridge";
  import type { IrApp } from "@gembarq/ir-types";
  import { GembarqRuntime, parseLogLevels } from "@gembarq/runtime-core";
  import { DomKeyEventSource, FileDropZoneRegistry } from "@gembarq/runtime-svelte";
  import { GembarqApp } from "@gembarq/runtime-svelte/svelte";
  import {
    ConfigValueError,
    SafePointGate,
    coerceConfig,
    describeBootError,
    installInstancerKeyGuards,
    routeOsDrop,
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
  }

  let { host, reloadIdleMs = 30_000 }: Props = $props();

  type View =
    | { kind: "booting" }
    | { kind: "error"; error: BootError }
    | { kind: "running"; info: BootInfo; runtime: GembarqRuntime };

  let view = $state<View>({ kind: "booting" });
  let pendingUpdate = $state<string | null>(null);
  let notice = $state<string | null>(null);
  const dropRegistry = new FileDropZoneRegistry();
  const gate = new SafePointGate(reloadIdleMs);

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
    });
    runtime.start();
    view = { kind: "running", info: res.info, runtime };
    notice = res.info.package.cacheReason
      ? "Package source unreachable: running the last cached package."
      : null;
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
      <dt>Stage</dt><dd>{view.error.stage}</dd>
    </dl>
    <button type="button" onclick={() => void start()}>Retry</button>
  </div>
{:else}
  <GembarqApp
    runtime={view.runtime}
    trustLevel={view.info.trust.level === "dev_unsigned" ? "dev_unsigned" : "verified"}
    {dropRegistry}
  />
  {#if notice || pendingUpdate}
    <div class="instancer-bar" role="status" data-testid="instancer-bar">
      {#if notice}<span>{notice}</span>{/if}
      {#if pendingUpdate}<span>Update {pendingUpdate} will be applied when the app is idle.</span>{/if}
    </div>
  {/if}
{/if}

<style>
  :global(html, body) {
    margin: 0;
    height: 100%;
    background: #0f172a;
    color: #e2e8f0;
    font-family: "Noto Sans Thai", "Noto Sans", "Segoe UI", system-ui, sans-serif;
  }
  .instancer-screen {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    min-height: 100vh;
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
    background: #1e293b;
    border: 1px solid #475569;
    padding: 12px 16px;
    max-width: 900px;
    white-space: pre-wrap;
    text-align: left;
  }
  dl {
    display: grid;
    grid-template-columns: auto auto;
    gap: 4px 12px;
    color: #94a3b8;
  }
  dt {
    text-align: right;
  }
  dd {
    margin: 0;
    text-align: left;
  }
  button {
    font-size: 1rem;
    padding: 8px 24px;
    background: #2563eb;
    color: white;
    border: none;
    border-radius: 4px;
    cursor: pointer;
  }
  .spinner {
    width: 40px;
    height: 40px;
    border: 4px solid #334155;
    border-top-color: #22c55e;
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
