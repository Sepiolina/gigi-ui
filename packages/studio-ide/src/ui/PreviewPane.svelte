<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import Icon from "./Icon.svelte";
  import type { IrApp } from "@gembarq/ir-types";
  import { emptyScenarioFile, mocksFileName, parseScenarioFile, type MockScenarioFile } from "@gembarq/mock-sim";
  import type { DocumentStore } from "../document/store.js";
  import type { StudioHost } from "../host.js";
  import { PreviewClient } from "../preview/frame.js";
  import type { LogRow, PreviewCommand, PreviewStatus, TraceRow } from "../preview/session.js";
  import ScenarioEditor from "./ScenarioEditor.svelte";
  import SimulatorPanel from "./SimulatorPanel.svelte";

  /**
   * Live Preview (RFC-001 §8.5): one click builds the IR in the worker and boots the runtime in
   * an iframe with `MockHost`. No network. The simulator panel sits beside it; the trace rows
   * are bound out to the shell, which shows them in its bottom panel.
   */
  interface Props {
    store: DocumentStore;
    host: StudioHost;
    /** Path of the open file (for `<app>.mocks.json` next to it). */
    filePath: string;
    sourceFile: string;
    viewVersion: number;
    readOnly: boolean;
    /** URL of the preview page (`preview.html` next to Studio's `index.html`). */
    previewUrl: string;
    /** Another tab is shown; the preview keeps running. */
    hidden?: boolean;
    /** Runtime trace rows (bindable; the shell shows them in its bottom panel). */
    rows?: TraceRow[];
    /** Log rows (bindable; the shell's Log tab, A-38). */
    logs?: LogRow[];
    /** Simulator / Scenarios side panel shown (bindable). */
    simOpen?: boolean;
  }

  let {
    store,
    host,
    filePath,
    sourceFile,
    viewVersion,
    readOnly,
    previewUrl,
    hidden = false,
    rows = $bindable([]),
    logs = $bindable([]),
    simOpen = $bindable(true),
  }: Props = $props();

  const MAX_ROWS = 5000;
  let frame = $state<HTMLIFrameElement | undefined>(undefined);
  let client: PreviewClient | null = null;
  let status = $state.raw<PreviewStatus | null>(null);
  let ir = $state.raw<IrApp | null>(null);
  let runningVersion = $state<number | null>(null);
  let starting = $state(false);
  let problem = $state<string | null>(null);
  let side = $state<"simulator" | "scenarios">("simulator");
  let mocksText = $state("");
  let savedMocksText = $state<string | null>(null);
  let mocksLoaded = $state(false);

  const mocksName = $derived(mocksFileName(sourceFile));
  const stale = $derived(runningVersion !== null && runningVersion !== viewVersion);
  const endpoints = $derived(
    ir ? ir.apis.flatMap((a) => a.endpoints.map((e) => `${a.name}.${e.name}`)) : [],
  );
  const canSaveMocks = $derived(typeof host.writeCompanion === "function");

  async function loadMocks(): Promise<void> {
    let text: string | null = null;
    try {
      text = (await host.readCompanion?.(filePath, mocksName)) ?? null;
    } catch {
      text = null;
    }
    savedMocksText = text;
    mocksText = text ?? "";
    mocksLoaded = true;
  }

  async function build(): Promise<IrApp | null> {
    await store.settled();
    if (!store.snapshot.parseOk) {
      problem = "The text has errors. Fix them to run the preview.";
      return null;
    }
    const raw = await store.client.build(store.uri, sourceFile);
    const payload = raw ? (JSON.parse(raw) as { ok: boolean; ir?: IrApp | null; diagnostics?: { severity: string; message: string }[] }) : null;
    if (!payload?.ok || !payload.ir) {
      const n = payload?.diagnostics?.filter((d) => d.severity === "error").length ?? 1;
      problem = `The app does not compile (${n} error${n === 1 ? "" : "s"} in Problems).`;
      return null;
    }
    return payload.ir;
  }

  /** Builds the current text and (re)starts the preview with the current scenarios. */
  async function start(): Promise<void> {
    if (starting) return;
    starting = true;
    problem = null;
    try {
      if (!mocksLoaded) await loadMocks();
      const version = viewVersion;
      const next = await build();
      if (!next) return;
      ir = next;
      if (mocksText.trim() === "") {
        mocksText = JSON.stringify(
          emptyScenarioFile(next.apis.flatMap((a) => a.endpoints.map((e) => `${a.name}.${e.name}`))),
          null,
          2,
        );
      }
      const parsed = parseScenarioFile(mocksText);
      if (!parsed.ok) {
        problem = `${mocksName} has errors: ${parsed.errors[0]}`;
        side = "scenarios";
        simOpen = true;
        return;
      }
      boot(next, parsed.file, version);
    } finally {
      starting = false;
    }
  }

  function boot(next: IrApp, mocks: MockScenarioFile, version: number): void {
    rows = [];
    logs = [];
    runningVersion = version;
    const scenario = status?.scenario;
    client?.load({ ir: next, mocks, ...(scenario && scenario in mocks.scenarios ? { scenario } : {}) });
  }

  function stop(): void {
    client?.stop();
    runningVersion = null;
    status = null;
  }

  function apply(mocks: MockScenarioFile): void {
    if (ir && runningVersion !== null) boot(ir, mocks, runningVersion);
    else void start();
  }

  async function saveMocks(): Promise<string | null> {
    if (!host.writeCompanion) return "Saving needs the desktop app.";
    const res = await host.writeCompanion(filePath, mocksName, mocksText);
    if (res.ok) {
      savedMocksText = mocksText;
      return null;
    }
    return res.conflict ? `${mocksName} changed on disk.` : res.message;
  }

  function runCmd(cmd: PreviewCommand): Promise<string | null> {
    if (!client || runningVersion === null) return Promise.resolve("The preview is not running.");
    return client.run($state.snapshot(cmd) as PreviewCommand);
  }

  onMount(() => {
    client = new PreviewClient(window, () => frame?.contentWindow ?? null, {
      onStarted: (errors) => {
        if (errors.length > 0) problem = `Config: ${errors.join("; ")}`;
      },
      onTrace: (batch) => {
        const next = rows.concat(batch);
        rows = next.length > MAX_ROWS ? next.slice(next.length - MAX_ROWS) : next;
      },
      onLog: (batch) => {
        const next = logs.concat(batch);
        logs = next.length > MAX_ROWS ? next.slice(next.length - MAX_ROWS) : next;
      },
      onStatus: (s) => {
        if (runningVersion !== null) status = s;
      },
      onFault: (m) => (problem = `Preview stopped: ${m}`),
    });
    if (!readOnly) void start();
  });

  onDestroy(() => {
    client?.stop();
    client?.dispose();
    client = null;
  });
</script>

<div class="preview-pane" class:hidden>
  <div class="preview-toolbar">
    <button class="btn primary" onclick={start} disabled={starting || readOnly} title="Build the current text and restart">
      <Icon name={runningVersion === null ? "play" : "restart"} size={15} />
      <span>{runningVersion === null ? "Run preview" : "Restart"}</span>
    </button>
    <button class="btn" onclick={stop} disabled={runningVersion === null}><Icon name="stop" size={14} /><span>Stop</span></button>
    <span class="run-state" class:running={runningVersion !== null}>
      <span class="status-dot" aria-hidden="true"></span>{runningVersion === null ? "Not running" : "Running"}
    </span>
    {#if status}
      <span class="tb-divider" aria-hidden="true"></span>
      <span class="chip-label">Station</span>
      <span class="station-chip" data-testid="preview-station">{status.station ?? "—"}</span>
      {#if status.busy}<span class="busy-chip">busy</span>{/if}
      <span class="chip-label">Scenario</span><span class="station-chip">{status.scenario}</span>
    {/if}
    {#if stale}
      <span class="stale-chip" role="status">Text changed · restart to apply</span>
    {/if}
    <span class="spacer"></span>
    <span class="mock-pill" title="Requests go to the mock simulator; nothing leaves this computer">MOCK API</span>
    <button
      class="btn toggle"
      aria-pressed={simOpen}
      aria-label={simOpen ? "Hide simulator" : "Show simulator"}
      title={simOpen ? "Hide simulator" : "Show simulator"}
      onclick={() => (simOpen = !simOpen)}><Icon name="panel-right" size={15} /><span>Simulator</span></button>
  </div>
  {#if problem}<p class="preview-problem" role="alert">{problem}</p>{/if}
  <div class="preview-body" class:sim-closed={!simOpen}>
    <iframe
      bind:this={frame}
      src={previewUrl}
      title="Live preview"
      class="preview-frame"
    ></iframe>
    <aside class="preview-side" hidden={!simOpen}>
      <div class="side-tabs" role="tablist" aria-label="Preview tools">
        <button role="tab" aria-selected={side === "simulator"} class:active={side === "simulator"} onclick={() => (side = "simulator")}>Simulator</button>
        <button role="tab" aria-selected={side === "scenarios"} class:active={side === "scenarios"} onclick={() => (side = "scenarios")}>Scenarios</button>
      </div>
      {#if side === "simulator"}
        <SimulatorPanel {status} {endpoints} run={runCmd} />
      {:else}
        <ScenarioEditor
          text={mocksText}
          fileName={mocksName}
          canSave={canSaveMocks}
          dirty={mocksText !== (savedMocksText ?? "")}
          onText={(t) => (mocksText = t)}
          onApply={apply}
          onSave={saveMocks}
        />
      {/if}
    </aside>
  </div>
</div>
