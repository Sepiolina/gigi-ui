<script lang="ts">
  import { message, tr } from "../i18n/index.js";
  import { onDestroy, onMount, untrack } from "svelte";
  import Icon from "./Icon.svelte";
  import type { IrApp } from "@gembarq/ir-types";
  import { mocksFileName, parseScenarioFile, type MockScenarioFile } from "@gembarq/mock-sim";
  import { addressWords } from "../model/connections.js";
  import type { DocumentStore } from "../document/store.js";
  import type { TestStep, ViewModel } from "@gembarq/ir-types/edit";
  import type { StudioHost } from "../host.js";
  import { PreviewClient } from "../preview/frame.js";
  import type { Recording } from "../apptest/recorder.js";
  import { ALL_SCREENS, type Breakpoint } from "../model/canvas.js";
  import ScreenSizeMenu from "./ScreenSizeMenu.svelte";
  import { ranSteps, type RanSteps } from "../model/ran.js";
  import type { CallDetail } from "../preview/call-detail.js";
  import { routeLive, type EventRun, type LiveMode, type LogRow, type PreviewCommand, type PreviewStatus, type TraceRow } from "../preview/session.js";
  import { starterScenarios } from "../preview/sample-mocks.js";
  import LiveDialog from "./LiveDialog.svelte";
  import ScenarioEditor from "./ScenarioEditor.svelte";
  import RecordBar from "./RecordBar.svelte";
  import SimulatorPanel from "./SimulatorPanel.svelte";
  import { shownTexts } from "./language.svelte.js";
  import { TestBench } from "./test-bench.svelte.js";
  import TestsPanel from "./TestsPanel.svelte";

  /**
   * Live Preview (RFC-001 §8.5): one click builds the IR in the worker and boots the runtime in
   * an iframe with `MockHost`. Nothing leaves this computer unless the author turns on Live mode
   * (A-52): then reads go to the test servers they saved, through the desktop host. The simulator panel sits beside it; the trace rows
   * are bound out to the shell, which shows them in its bottom panel.
   */
  /** The whole window of a client PC, made to fit; or `null` to use the space there is (A-56). */
  let screen = $state.raw<Breakpoint | null>(null);
  let stageWidth = $state(0);
  let stageHeight = $state(0);
  const screenScale = $derived(screen ? Math.min(1, (stageWidth - 24) / screen.width, (stageHeight - 24) / screen.height) : 1);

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
    /** Log rows (bindable; the shell's Timeline, A-38, A-40). */
    logs?: LogRow[];
    /** What calls sent and got back, for the Timeline (bindable, A-50). */
    calls?: CallDetail[];
    /** What the last run of each event did, for the Event Sheet (bindable, A-50). */
    ran?: RanSteps | null;
    /** Simulator / Scenarios side panel shown (bindable). */
    simOpen?: boolean;
    /** Edits reach the running app by themselves (bindable, A-41). */
    liveApply?: boolean;
    /** Goes to Layout, offered while the app has nothing to show (A-53). */
    onLayout?: (() => void) | undefined;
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
    calls = $bindable([]),
    ran = $bindable(null),
    simOpen = $bindable(true),
    liveApply = $bindable(true),
    onLayout,
  }: Props = $props();

  const MAX_ROWS = 5000;
  const MAX_CALLS = 200;
  /** The source the running app was built from: the runtime names steps by their place in it. */
  let built: { view: ViewModel; text: string } | null = null;
  let runs = $state.raw<readonly EventRun[]>([]);
  let frame = $state<HTMLIFrameElement | undefined>(undefined);
  let client: PreviewClient | null = null;
  let status = $state.raw<PreviewStatus | null>(null);
  let ir = $state.raw<IrApp | null>(null);
  let runningVersion = $state<number | null>(null);
  let starting = $state(false);
  let applying = $state(false);
  /** Why the newest text is not running (it does not compile), shown on the stale chip. */
  let held = $state<string | null>(null);
  /** Shown for a moment after an edit reached the app. */
  let appliedFlash = $state(false);
  let flashTimer: ReturnType<typeof setTimeout> | null = null;
  let problem = $state<string | null>(null);
  let side = $state<"simulator" | "scenarios" | "tests">("simulator");
  let mocksText = $state("");
  let savedMocksText = $state<string | null>(null);
  let mocksLoaded = $state(false);

  /** Live mode: always off at first, and off again after Stop. */
  let live = $state.raw<LiveMode | null>(null);
  let choosingLive = $state(false);
  const canLive = $derived(typeof host.liveRequest === "function" && typeof host.testServers === "function");
  const liveApis = $derived.by(() => {
    const v = store.snapshot.view;
    void viewVersion;
    return v.apis.map((a) => ({ name: a.name, address: addressWords(v, a).replace(/, unless.*$/, "") }));
  });

  function setLive(mode: LiveMode | null): void {
    live = mode;
    choosingLive = false;
    if (runningVersion !== null) void runCmd({ kind: "live", mode });
  }

  /** Nothing is on any screen: say so instead of showing an empty one. */
  const blank = $derived(ir !== null && ir.stations.every((x) => x.layout.length === 0));

  // --- Tests of the app (A-66) ---
  const bench = new TestBench(() => ({ client: store.client, host, path: filePath, name: sourceFile }));
  // Again in another language: the compiler words the steps (A-69).
  $effect(() => {
    void shownTexts();
    untrack(() => void bench.load());
  });
  /** The test being recorded, and the scenario it started with. */
  let recording = $state.raw<Recording | null>(null);
  let recordingIn = "";
  let recordedWords = $state.raw<readonly TestStep[]>([]);
  let openTest = $state<string | null>(null);
  const cannotRecord = $derived(readOnly ? tr("The app is read-only now.") : blank ? tr("Put something on the screen first.") : null);
  const failedTests = $derived(Object.values(bench.results).filter((t) => !t.ok).length);

  /** The app starts again, as a test does, and what is done from then on is written down. */
  async function startRecording(): Promise<void> {
    live = null;
    recordedWords = [];
    // What a scanner or a server does is recorded too.
    side = "simulator";
    recording = { steps: [], texts: [], buttons: [], note: null };
    await start();
    if (problem !== null || runningVersion === null) recording = null;
  }

  /** The steps in the words the compiler has for them. */
  async function recorded(r: Recording): Promise<void> {
    if (!recording) return;
    recording = r;
    const read = await store.client.readTests(JSON.stringify({ tests: [{ name: "Recording", steps: r.steps }] }));
    if (recording === r && read.tests[0]) recordedWords = read.tests[0].steps;
  }

  function endRecording(): void {
    client?.record("end");
    recording = null;
    side = "tests";
  }

  async function saveTest(name: string): Promise<string | null> {
    if (!recording) return null;
    const several = (status?.scenarios.length ?? 0) > 1;
    const err = await bench.add({ name, ...(several && recordingIn ? { scenario: recordingIn } : {}), steps: recording.steps });
    if (err !== null) return err;
    endRecording();
    openTest = name;
    void runTests(name);
    return null;
  }

  async function runTests(only?: string): Promise<void> {
    await store.settled();
    if (!mocksLoaded) await loadMocks();
    await bench.run(store.text, viewVersion, mocksText.trim() === "" ? null : mocksText, only);
  }

  /** Opens the tests beside the app. */
  export function showTests(): void {
    simOpen = true;
    side = "tests";
  }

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

  /** Builds the current text: the IR, or why it does not compile. */
  async function compile(): Promise<{ ir: IrApp; from: { view: ViewModel; text: string } } | { error: string }> {
    await store.settled();
    const from = { view: store.snapshot.view, text: store.text };
    if (!store.snapshot.parseOk) return { error: tr("The text has errors. Fix them to run the preview.") };
    const raw = await store.client.build(store.uri, sourceFile);
    const payload = raw ? (JSON.parse(raw) as { ok: boolean; ir?: IrApp | null; diagnostics?: { severity: string; message: string }[] }) : null;
    if (!payload?.ok || !payload.ir) {
      const n = payload?.diagnostics?.filter((d) => d.severity === "error").length ?? 1;
      return { error: n === 1 ? tr("The app does not compile (1 error in Problems).") : tr("The app does not compile ({1} errors in Problems).", n) };
    }
    return { ir: payload.ir, from };
  }

  async function build(): Promise<{ ir: IrApp; from: { view: ViewModel; text: string } } | null> {
    const res = await compile();
    if ("error" in res) {
      problem = message(res.error);
      return null;
    }
    return res;
  }

  function currentMocks(): MockScenarioFile | null {
    const parsed = parseScenarioFile(mocksText);
    return parsed.ok ? parsed.file : null;
  }

  let applyJob: Promise<boolean> | null = null;

  /** Only one at a time: who asks meanwhile gets the result of the running one. */
  function applyEdits(): Promise<boolean> {
    applyJob ??= doApply().finally(() => (applyJob = null));
    return applyJob;
  }

  /**
   * Sends the newest text to the running app without a restart (A-41): same screen, the values
   * that still fit. Text that does not compile leaves the last good version running.
   */
  async function doApply(): Promise<boolean> {
    if (applying || starting || recording || runningVersion === null) return false;
    applying = true;
    try {
      const version = viewVersion;
      const res = await compile();
      if (runningVersion === null) return false;
      if ("error" in res) {
        held = message(res.error);
        return false;
      }
      const mocks = currentMocks();
      if (!mocks) {
        held = tr("{1} has errors.", mocksName);
        return false;
      }
      held = null;
      problem = null;
      ir = res.ir;
      runs = [];
      built = res.from;
      runningVersion = version;
      client?.apply({ ir: res.ir, mocks, ...(status?.scenario ? { scenario: status.scenario } : {}) });
      appliedFlash = true;
      if (flashTimer) clearTimeout(flashTimer);
      flashTimer = setTimeout(() => (appliedFlash = false), 1600);
      return true;
    } finally {
      applying = false;
    }
  }

  // Edits apply by themselves a moment after typing stops.
  $effect(() => {
    const v = viewVersion;
    if (!liveApply || readOnly || recording || runningVersion === null || v === runningVersion) return;
    const t = setTimeout(() => void applyEdits(), 350);
    return () => clearTimeout(t);
  });

  /**
   * Runs one Event Sheet event in the preview (▶, A-41): starts the preview or applies the
   * newest text first. Resolves to why it did not run, or `null`.
   */
  export async function runEvent(scope: string | null, index: number, binders: readonly string[]): Promise<string | null> {
    if (readOnly) return tr("The preview does not run in read-only mode.");
    if (recording) return tr("A test is being recorded. Finish it first.");
    if (runningVersion === null || startJob) {
      await start();
      if (runningVersion === null) return problem ?? tr("The preview did not start.");
    } else {
      // An older edit may still be on its way to the app; then the newest needs another turn.
      for (let turn = 0; turn < 3 && runningVersion !== null && runningVersion !== viewVersion; turn++) {
        await applyEdits();
        if (held) return held;
      }
    }
    return runCmd({ kind: "run_event", scope, index, binders: [...binders] });
  }

  let startJob: Promise<void> | null = null;

  /** Builds the current text and (re)starts the preview with the current scenarios. */
  function start(): Promise<void> {
    startJob ??= doStart().finally(() => (startJob = null));
    return startJob;
  }

  async function doStart(): Promise<void> {
    starting = true;
    problem = null;
    try {
      if (!mocksLoaded) await loadMocks();
      const version = viewVersion;
      const made = await build();
      if (!made) return;
      const next = made.ir;
      ir = next;
      if (mocksText.trim() === "") {
        mocksText = JSON.stringify(starterScenarios(next), null, 2);
      }
      const parsed = parseScenarioFile(mocksText);
      if (!parsed.ok) {
        problem = tr("{1} has errors: {2}", mocksName, parsed.errors[0] ?? "");
        side = "scenarios";
        simOpen = true;
        return;
      }
      built = made.from;
      boot(next, parsed.file, version);
    } finally {
      starting = false;
    }
  }

  function boot(next: IrApp, mocks: MockScenarioFile, version: number): void {
    rows = [];
    logs = [];
    calls = [];
    runs = [];
    held = null;
    runningVersion = version;
    const scenario = status?.scenario;
    const known = scenario && scenario in mocks.scenarios ? scenario : undefined;
    recordingIn = known ?? Object.keys(mocks.scenarios)[0] ?? "";
    client?.load({ ir: next, mocks, ...(known ? { scenario: known } : {}), ...(live ? { live } : {}), ...(recording ? { record: true } : {}) });
  }

  // The marks fit the text the app was built from: an edit hides them until the app runs it.
  $effect(() => {
    ran = runningVersion !== null && runningVersion === viewVersion && built && runs.length ? ranSteps(built.view, built.text, runs) : null;
  });

  function stop(): void {
    client?.stop();
    recording = null;
    live = null;
    runningVersion = null;
    status = null;
  }

  /** New scenarios reach the running app without a restart (A-41). */
  function apply(mocks: MockScenarioFile): void {
    // The recording goes on with the answers it started with.
    if (recording) return;
    if (ir && runningVersion !== null) {
      client?.apply({ ir, mocks, ...(status?.scenario ? { scenario: status.scenario } : {}) });
    } else void start();
  }

  async function saveMocks(): Promise<string | null> {
    if (!host.writeCompanion) return tr("Saving needs the desktop app.");
    const res = await host.writeCompanion(filePath, mocksName, mocksText);
    if (res.ok) {
      savedMocksText = mocksText;
      return null;
    }
    return res.conflict ? tr("{1} changed on disk.", mocksName) : message(res.message);
  }

  /**
   * Studio added an answer to the mocks file (A-49, A-52): `change` does the same to the scenarios
   * being edited. `saved` is the file as just written, or `null` if it could not be written.
   */
  export function mocksChanged(change: (text: string) => string | null, saved: string | null, now = false): void {
    if (!mocksLoaded) return;
    const unchanged = mocksText === (savedMocksText ?? "");
    const next = unchanged && saved !== null ? saved : change(mocksText);
    if (next !== null) mocksText = next;
    if (saved !== null) savedMocksText = saved;
    const mocks = now && runningVersion !== null ? currentMocks() : null;
    if (mocks) apply(mocks);
  }

  /** The scenarios of the running preview, and the one it uses. */
  export function scenarios(): { names: readonly string[]; now: string } | null {
    return status ? { names: status.scenarios, now: status.scenario } : null;
  }

  function runCmd(cmd: PreviewCommand): Promise<string | null> {
    if (!client || runningVersion === null) return Promise.resolve(tr("The preview is not running."));
    return client.run($state.snapshot(cmd) as PreviewCommand);
  }

  onMount(() => {
    client = new PreviewClient(window, () => frame?.contentWindow ?? null, {
      onStarted: (errors) => {
        if (errors.length > 0) problem = tr("Settings: {1}", errors.join("; "));
      },
      onTrace: (batch) => {
        const next = rows.concat(batch);
        rows = next.length > MAX_ROWS ? next.slice(next.length - MAX_ROWS) : next;
      },
      onLog: (batch) => {
        const next = logs.concat(batch);
        logs = next.length > MAX_ROWS ? next.slice(next.length - MAX_ROWS) : next;
      },
      onCalls: (batch) => (calls = calls.concat(batch).slice(-MAX_CALLS)),
      onRuns: (list) => (runs = list),
      onStatus: (s) => {
        if (runningVersion !== null) status = s;
      },
      onRecording: (r) => void recorded(r),
      // This side decides, whatever the page asks for.
      onLive: async (spec, signal) => {
        if (!live || !host.liveRequest || routeLive(live, spec) !== "send") return { ok: false, error: { tag: "Denied", message: tr("Live mode is off for this request.") } };
        return host.liveRequest(filePath, $state.snapshot(spec) as typeof spec, live.changes, signal);
      },
      onAsset: async (path) => (await host.readAsset?.(filePath, path)) ?? null,
      onFault: (m) => {
        problem = tr("Preview stopped: {1}", m);
        recording = null;
      },
    });
    if (!readOnly) void start();
  });

  onDestroy(() => {
    if (flashTimer) clearTimeout(flashTimer);
    client?.stop();
    client?.dispose();
    client = null;
  });
</script>

<div class="preview-pane" class:hidden>
  <div class="preview-toolbar">
    <button class="btn primary" onclick={() => void start()} disabled={starting || readOnly || recording !== null} title={tr("Build the current text and restart")}>
      <Icon name={runningVersion === null ? "play" : "restart"} size={15} />
      <span>{runningVersion === null ? tr("Run preview") : tr("Restart")}</span>
    </button>
    <button class="btn" aria-label={tr("Stop")} title={tr("Stop the app")} onclick={stop} disabled={runningVersion === null || recording !== null}><Icon name="stop" size={14} /><span class="pt-word">{tr("Stop")}</span></button>
    <span class="run-state" class:running={runningVersion !== null}>
      <span class="status-dot" aria-hidden="true"></span><span class="run-word">{runningVersion === null ? tr("Not running") : tr("Running")}</span>
    </span>
    {#if status}
      <span class="tb-divider" aria-hidden="true"></span>
      <span class="chip-label">{tr("Screen")}</span>
      <span class="station-chip" data-testid="preview-station">{status.station ?? "—"}</span>
      {#if status.busy}<span class="busy-chip">{tr("busy")}</span>{/if}
      {#if !simOpen}<span class="chip-label">{tr("Scenario")}</span><span class="station-chip">{status.scenario}</span>{/if}
    {/if}
    {#if stale && (held || !liveApply)}
      <span class="stale-chip" role="status" title={held ?? undefined}>
        {held ? tr("Has errors · running the last good version") : tr("Text changed")}
      </span>
      {#if !held}
        <button class="btn" onclick={() => void applyEdits()} disabled={applying}>{tr("Apply edits")}</button>
      {/if}
    {:else if appliedFlash}
      <span class="applied-chip" role="status">{tr("Edits applied")}</span>
    {/if}
    <span class="spacer"></span>
    <ScreenSizeMenu label={tr("Screen to try it on")} screens={ALL_SCREENS} current={screen} onPick={(b) => (screen = b)} onFree={() => (screen = null)} />
    {#if live}
      <span class="live-pill" role="status" title={tr("Requests of {1} go to test servers. {2}", live.apis.join(', '), live.changes ? tr("Changes are sent too.") : tr("Only reads are sent."))}>{tr("LIVE")}{live.changes ? "" : ` · ${tr("reads only")}`}</span>
      <button class="btn" onclick={() => (choosingLive = true)}>{tr("Live mode…")}</button>
      <button class="btn" onclick={() => setLive(null)}>{tr("Turn Live off")}</button>
    {:else if canLive && liveApis.length}
      <button class="btn" disabled={filePath === "" || readOnly || recording !== null} title={filePath === "" ? tr("Save the app first. Test servers belong to the app's file.") : tr("Ask your test servers instead of the simulator")} onclick={() => (choosingLive = true)}>{tr("Live mode…")}</button>
    {/if}
    <label class="live-apply" title={tr("Apply edits to the running app as you type. It stays on the same screen and keeps values whose type did not change.")}>
      <input type="checkbox" aria-label={tr("Apply edits live")} bind:checked={liveApply} />{tr("Apply edits")}<span class="pt-word"> {tr("live")}</span>
    </label>
    <button
      class="btn toggle"
      aria-pressed={simOpen}
      aria-label={simOpen ? tr("Hide simulator") : tr("Show simulator")}
      title={simOpen ? tr("Hide simulator") : tr("Show simulator")}
      onclick={() => (simOpen = !simOpen)}><Icon name="panel-right" size={15} /><span class="pt-word">{tr("Simulator")}</span></button>
  </div>
  {#if problem}<p class="preview-problem" role="alert">{problem}</p>{/if}
  <div class="preview-body" class:sim-closed={!simOpen} class:live={live !== null}>
    <div class="preview-stage" class:sized={screen !== null} bind:clientWidth={stageWidth} bind:clientHeight={stageHeight}>
      <iframe
        bind:this={frame}
        src={previewUrl}
        title={tr("Live preview")}
        class="preview-frame"
        style:width={screen ? `${screen.width}px` : undefined}
        style:height={screen ? `${screen.height}px` : undefined}
        style:left={screen ? `${Math.max(0, (stageWidth - screen.width * screenScale) / 2)}px` : undefined}
        style:top={screen ? `${Math.max(0, (stageHeight - screen.height * screenScale) / 2)}px` : undefined}
        style:transform={screen ? `scale(${screenScale})` : undefined}
      ></iframe>
      {#if blank}
        <div class="preview-blank">
          <span class="empty-icon" aria-hidden="true"><Icon name="layout" size={26} /></span>
          <p class="empty-title">{tr("Nothing to show yet")}</p>
          <p class="muted">{tr("Put something on the screen first, then try it here.")}</p>
          {#if onLayout}<button class="btn primary" onclick={onLayout}>{tr("Go to Layout")}</button>{/if}
        </div>
      {/if}
    </div>
    <aside class="preview-side" hidden={!simOpen}>
      {#if recording}
        <RecordBar
          {recording}
          words={recordedWords}
          fileName={bench.fileName}
          canSave={bench.canSave}
          taken={(n) => bench.taken(n)}
          onAdd={(step) => client?.record({ add: $state.snapshot(step) })}
          onRemove={(i) => client?.record({ remove: i })}
          onSave={saveTest}
          onCancel={endRecording}
        />
      {/if}
      <div class="side-tabs" role="tablist" aria-label={tr("Preview tools")}>
        <button role="tab" aria-selected={side === "simulator"} class:active={side === "simulator"} onclick={() => (side = "simulator")}>{tr("Simulator")}</button>
        <button role="tab" aria-selected={side === "scenarios"} class:active={side === "scenarios"} onclick={() => (side = "scenarios")}>{tr("Scenarios")}</button>
        <button role="tab" data-guide="tests-tab" aria-selected={side === "tests"} class:active={side === "tests"} class:failing={failedTests > 0} onclick={() => (side = "tests")}>{tr("Tests")}</button>
      </div>
      {#if side === "simulator"}
        <SimulatorPanel {status} {endpoints} run={runCmd} />
      {:else if side === "tests"}
        <TestsPanel {bench} version={viewVersion} cannotRecord={recording ? tr("A test is being recorded.") : cannotRecord} onRun={(only) => void runTests(only)} onRecord={() => void startRecording()} bind:open={openTest} />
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

{#if choosingLive}
  <LiveDialog {host} {filePath} apis={liveApis} now={live} onStart={setLive} onClose={() => (choosingLive = false)} />
{/if}
