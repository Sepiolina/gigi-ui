<script lang="ts" module>
  /** What the app that Play started is doing (A-71). */
  export type PlayState = "stopped" | "starting" | "running" | "paused";
</script>

<script lang="ts">
  import { message, tr } from "../i18n/index.js";
  import { onDestroy, untrack } from "svelte";
  import Icon from "./Icon.svelte";
  import type { IrApp } from "@gembarq/ir-types";
  import { mocksFileName, parseScenarioFile, type MockScenarioFile, type NetworkName } from "@gembarq/mock-sim";
  import { addressWords } from "../model/connections.js";
  import type { DocumentStore } from "../document/store.js";
  import type { TestStep, ViewModel } from "@gembarq/ir-types/edit";
  import type { StudioHost } from "../host.js";
  import { PreviewClient, type FrameWindow, type PostTarget } from "../preview/frame.js";
  import { openBrowserPlayWindow, playChannel, playUrl, type PlayWindow } from "../preview/play-window.js";
  import type { PlayIn } from "./layout.js";
  import type { Recording } from "../apptest/recorder.js";
  import { ALL_SCREENS, type Breakpoint } from "../model/canvas.js";
  import ScreenSizeMenu from "./ScreenSizeMenu.svelte";
  import { ranSteps, type RanSteps } from "../model/ran.js";
  import type { CallDetail } from "../preview/call-detail.js";
  import { routeLive, type DataNow, type EventRun, type LiveMode, type LogRow, type PreviewCommand, type PreviewStatus, type TraceRow } from "../preview/session.js";
  import { starterScenarios } from "../preview/sample-mocks.js";
  import LiveDialog from "./LiveDialog.svelte";
  import { mistakeWords } from "../model/mistake-words.js";
  import { checkServers, type Spot } from "../model/server-checks.js";
  import { switchedCount, switchRules, type Switches } from "../model/switches.js";
  import ServerSetup from "./ServerSetup.svelte";
  import { ServersFile } from "./servers-file.svelte.js";
  import RecordBar from "./RecordBar.svelte";
  import SimulatorPanel from "./SimulatorPanel.svelte";
  import { shownTexts } from "./language.svelte.js";
  import { TestBench } from "./test-bench.svelte.js";
  import TestsPanel from "./TestsPanel.svelte";

  /**
   * Live Preview (RFC-001 §8.5): one click builds the IR in the worker and boots the runtime with
   * `MockHost`, in a window of its own (A-71) or in an iframe here. Nothing leaves this computer unless the author turns on Live mode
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
    /** Where Play runs the app (A-71). */
    playIn?: PlayIn;
    /** Room for the app in its own window. */
    playSize?: Breakpoint;
    /** The window stays in front of Studio. */
    playOnTop?: boolean;
    /** How the network behaves (bindable, A-72). */
    network?: NetworkName;
    /** What the app is doing, for the buttons in the top bar (bindable). */
    running?: PlayState;
    /** Servers with changes that are not saved (bindable, A-73). */
    unsavedServers?: string | null;
    /** Servers that were not saved when Studio closed, to bring back (A-73). */
    restored?: string | null;
    onPlaySize?: ((b: Breakpoint) => void) | undefined;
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
    playIn = "studio",
    playSize = { id: "own", label: "1280 × 800", width: 1280, height: 800 },
    playOnTop = false,
    network = $bindable("instant"),
    running = $bindable("stopped"),
    unsavedServers = $bindable(null),
    restored = null,
    onPlaySize,
    onLayout,
  }: Props = $props();

  const MAX_ROWS = 5000;
  const MAX_CALLS = 200;
  /** The source the running app was built from: the runtime names steps by their place in it. */
  let built: { view: ViewModel; text: string } | null = null;
  let runs = $state.raw<readonly EventRun[]>([]);
  let frame = $state<HTMLIFrameElement | undefined>(undefined);
  let client: PreviewClient | null = null;
  /** The window the app plays in, and Studio's end of the channel to it. */
  let win = $state.raw<PlayWindow | null>(null);
  let link: ReturnType<typeof playChannel> | null = null;
  let winSize = $state.raw<{ width: number; height: number } | null>(null);
  const ownWindow = $derived(playIn === "window");
  /** The screen to open first: **Play this screen**. Kept until the app is stopped. */
  let startAt: string | undefined;
  $effect(() => {
    running = runningVersion === null ? (starting ? "starting" : "stopped") : status?.paused ? "paused" : "running";
  });
  let status = $state.raw<PreviewStatus | null>(null);
  /** The scenario in use, also for the next start; `null` for the first one of the file. */
  let chosen = $state<string | null>(null);
  $effect(() => {
    if (status) chosen = status.scenario;
  });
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
  let side = $state<"simulator" | "scenarios" | "data" | "tests">("simulator");
  /** `<app>.mocks.json` as it is edited here (A-73). */
  const servers = new ServersFile();
  /** What requests do for now (A-74): of this window only, not of the file. */
  let switches = $state.raw<Switches>({});
  const switched = $derived(ir ? switchedCount(ir, switches) : 0);
  const parsedServers = $derived(parseScenarioFile(servers.text));
  /** What the app did to its made-up data, while it plays. */
  let dataNow = $state.raw<DataNow | null>(null);
  let spot = $state.raw<Spot | null>(null);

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
    // A test cannot know what is switched here.
    switches = {};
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
    if (!servers.loaded) await loadMocks();
    const there = parsedServers.ok ? Object.keys(parsedServers.file.scenarios) : [];
    await bench.run(store.text, viewVersion, servers.text.trim() === "" ? null : servers.text, only, (n) => servers.nameNow(n, there));
  }

  /** Opens the tests beside the app. */
  export function showTests(): void {
    simOpen = true;
    side = "tests";
  }

  /** The size the window has now, under the name of the screen it matches. */
  function sized(at: { width: number; height: number }): Breakpoint {
    return ALL_SCREENS.find((x) => x.width === at.width && x.height === at.height) ?? { id: "own", label: `${at.width} × ${at.height}`, ...at };
  }

  /** With room to spare, the simulator stands beside the servers and the tests. */
  let bodyWidth = $state(0);
  const roomy = $derived(ownWindow && bodyWidth >= 820);
  const tab = $derived(roomy && side === "simulator" ? "scenarios" : side);
  const scenarioNames = $derived.by(() => {
    if (status) return status.scenarios;
    return parsedServers.ok ? Object.keys(parsedServers.file.scenarios) : [];
  });

  const mocksName = $derived(mocksFileName(sourceFile));
  const stale = $derived(runningVersion !== null && runningVersion !== viewVersion);
  const canSaveMocks = $derived(typeof host.writeCompanion === "function");

  async function onDisk(): Promise<string | null> {
    return (await host.readCompanion?.(filePath, mocksName).catch(() => null)) ?? null;
  }

  async function loadMocks(): Promise<void> {
    const text = await onDisk();
    if (servers.loaded) return;
    servers.load(text);
    // Changes that Studio kept when it closed (A-33).
    if (restored !== null) servers.edit(restored);
  }

  $effect(() => {
    const text = restored;
    if (text !== null) untrack(() => (servers.loaded ? changeServers(text) : void loadMocks()));
  });

  /** Somebody may have changed the file since it was read: a clean copy follows it. */
  async function followDisk(): Promise<void> {
    if (!servers.loaded) return loadMocks();
    if (servers.unsaved || !canSaveMocks) return;
    const text = await onDisk();
    if (text !== null && text !== servers.saved && !servers.unsaved) servers.load(text);
  }

  /** Until the author changes them, the made-up answers follow the requests of the app. */
  function makeUp(app: IrApp): void {
    if (servers.text.trim() === "" || servers.madeUp) servers.fill(`${JSON.stringify(starterScenarios(app), null, 2)}\n`);
  }

  /** What is wrong in the servers and their data, for the list beside them. */
  const findings = $derived(ir && parsedServers.ok ? checkServers(ir, parsedServers.file, chosen ?? "", bench.tests.map((t) => ({ name: t.name, scenario: t.scenario ? servers.nameNow(t.scenario, Object.keys(parsedServers.ok ? parsedServers.file.scenarios : {})) : null }))) : []);
  const inData = (at: Spot): boolean => at.kind !== "case" && at.kind !== "tests";
  const wrongIn = (data: boolean): boolean => findings.some((f) => f.level === "wrong" && inData(f.spot) === data);
  $effect(() => {
    unsavedServers = canSaveMocks && servers.loaded && servers.unsaved ? servers.text : null;
  });

  let soon: ReturnType<typeof setTimeout> | undefined;
  /** An edit of the servers reaches the running app, once typing pauses. */
  function changeServers(text: string, typing = false): void {
    servers.edit(text, typing);
    applySoon(typing ? 300 : 0);
  }

  function applySoon(ms: number): void {
    clearTimeout(soon);
    const now = (): void => {
      if (parsedServers.ok) apply(parsedServers.file);
    };
    // At once, as a scenario that is new in the file may be picked right after.
    if (ms === 0) now();
    else soon = setTimeout(now, ms);
  }

  function undoServers(redo: boolean): void {
    if (redo ? servers.redo() : servers.undo()) applySoon(0);
  }

  /** Shows the place of a finding. */
  function show(at: Spot): void {
    simOpen = true;
    if (at.kind === "tests") side = "tests";
    else {
      side = at.kind === "case" ? "scenarios" : "data";
      if (at.kind === "case" && at.scenario !== chosen) void pickScenario(at.scenario);
      spot = { ...at };
    }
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
    return parsedServers.ok ? parsedServers.file : null;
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
      if (servers.madeUp) makeUp(res.ir);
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
      client?.apply({ ir: res.ir, mocks, ...(startAt !== undefined ? { startAt } : {}), ...(chosen !== null ? { scenario: chosen } : {}) });
      if (switchedCount(res.ir, switches) > 0) setSwitches(switches);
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
    if (status?.paused) togglePause();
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
    win?.focus();
    return runCmd({ kind: "run_event", scope, index, binders: [...binders] });
  }

  /**
   * Play and Restart in the top bar (A-71): the app starts, with the screen `at` if one is given.
   * Resolves to why it did not, or `null`.
   */
  export async function play(at?: string): Promise<string | null> {
    if (recording) return tr("A test is being recorded. Finish it first.");
    const already = startJob;
    if (already) {
      // Opening Preview has just started it.
      await already;
      if (at === startAt && runningVersion !== null) return problem;
    }
    startAt = at;
    await start();
    return problem;
  }

  /** The app stands still, or goes on. */
  export function togglePause(): void {
    if (runningVersion !== null && !recording) void runCmd({ kind: "pause", on: !status?.paused });
  }

  export function stopApp(): void {
    if (!recording) stop();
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
      await followDisk();
      const version = viewVersion;
      const made = await build();
      if (!made) return;
      const next = made.ir;
      ir = next;
      makeUp(next);
      const parsed = parsedServers;
      if (!parsed.ok) {
        problem = tr("{1} has errors: {2}", mocksName, mistakeWords(parsed.mistakes[0]!));
        side = "scenarios";
        simOpen = true;
        return;
      }
      if (ownWindow && !(await showWindow(next.app.name, next.app.window === "fullscreen"))) return;
      built = made.from;
      boot(next, parsed.file, version);
    } finally {
      starting = false;
    }
  }

  /** Opens the window, or brings the one that is there to the front. */
  async function showWindow(title: string, fullscreen: boolean): Promise<boolean> {
    if (win) {
      win.focus();
      return true;
    }
    const id = crypto.randomUUID().replaceAll("-", "");
    const channel = playChannel(id);
    dropLink();
    link = channel;
    connect(channel.self, () => channel.target);
    let made: PlayWindow | null = null;
    try {
      made = await (host.openPlayWindow?.bind(host) ?? openBrowserPlayWindow)({
        id,
        url: playUrl(previewUrl, id),
        title,
        width: playSize.width,
        height: playSize.height,
        onTop: playOnTop,
        fullscreen,
        // Closing the window stops the app, as closing a game does.
        onClosed: () => {
          if (link !== channel) return;
          win = null;
          stop();
        },
      });
    } catch (e) {
      problem = tr("The window for your app did not open: {1}", message(e instanceof Error ? e.message : String(e)));
      dropLink();
      return false;
    }
    if (!made) {
      problem = tr("The browser did not let Studio open a window for your app. Allow pop-up windows for this page, or choose “Inside Studio” in the menu next to Play.");
      dropLink();
      return false;
    }
    win = made;
    return true;
  }

  /** Ends the talk with the window; the client goes with it. */
  function dropLink(): void {
    client?.dispose();
    client = null;
    link?.close();
    link = null;
    winSize = null;
  }

  // Another size chosen while the app plays reaches its window at once.
  let askedSize = untrack(() => playSize);
  $effect(() => {
    const next = playSize;
    if (next.width === askedSize.width && next.height === askedSize.height) return;
    askedSize = next;
    untrack(() => win)?.resize(next.width, next.height);
  });

  function boot(next: IrApp, mocks: MockScenarioFile, version: number): void {
    rows = [];
    logs = [];
    calls = [];
    runs = [];
    dataNow = null;
    held = null;
    runningVersion = version;
    const scenario = chosen;
    const known = scenario !== null && Object.hasOwn(mocks.scenarios, scenario) ? scenario : undefined;
    recordingIn = known ?? Object.keys(mocks.scenarios)[0] ?? "";
    client?.load({ ir: next, mocks, ...(known ? { scenario: known } : {}), network, switches: switchRules(next, switches), ...(startAt !== undefined ? { startAt } : {}), ...(live ? { live } : {}), ...(recording ? { record: true } : {}) });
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
    dataNow = null;
    startAt = undefined;
    if (ownWindow || link) {
      win?.close();
      win = null;
      dropLink();
    }
  }

  /** New scenarios reach the running app without a restart (A-41); otherwise the next start has them. */
  function apply(mocks: MockScenarioFile): void {
    // The recording goes on with the answers it started with.
    if (recording) return;
    if (ir && runningVersion !== null) client?.apply({ ir, mocks, ...(chosen !== null && Object.hasOwn(mocks.scenarios, chosen) ? { scenario: chosen } : {}) });
  }

  function pickScenario(name: string): Promise<string | null> {
    chosen = name;
    return runningVersion === null ? Promise.resolve(null) : runCmd({ kind: "scenario", name });
  }

  /** Opens the case that answered a call, from the Timeline (A-72). */
  export function showCase(call: CallDetail): void {
    simOpen = true;
    side = "scenarios";
    spot = { kind: "case", ...(call.rule ?? { scenario: chosen ?? "", key: call.name, index: 0 }) };
  }

  // The servers and their requests are there before the first start, and follow every edit.
  $effect(() => {
    const version = viewVersion;
    if (hidden || readOnly || runningVersion !== null) return;
    const t = setTimeout(async () => {
      if (starting || runningVersion !== null) return;
      if (!servers.loaded) await loadMocks();
      const res = await compile();
      if ("error" in res || version !== viewVersion || runningVersion !== null) return;
      ir = res.ir;
      makeUp(res.ir);
    }, 60);
    return () => clearTimeout(t);
  });

  /** Saving the app keeps the changed servers too (A-72). Resolves to why it could not, or `null`. */
  export async function saveServers(): Promise<string | null> {
    if (!servers.loaded || !host.writeCompanion || !servers.unsaved) return null;
    if (!parsedServers.ok) {
      show({ kind: "case", scenario: chosen ?? "", key: "", index: 0 });
      return tr("{1} was not saved: it has errors.", mocksName);
    }
    return saveMocks();
  }

  /** The servers for an app that is saved under another name, or `null` if they are as on the disk. */
  export function serversToMove(): string | null {
    return servers.loaded && servers.unsaved && parsedServers.ok ? servers.text : null;
  }

  /** They are next to the app under its new name now. */
  export function serversMoved(text: string): void {
    if (servers.text === text) servers.markSaved(text);
  }

  /** `mine` writes over what somebody else saved meanwhile. */
  async function saveMocks(mine = false): Promise<string | null> {
    if (!host.writeCompanion) return tr("Saving needs the desktop app.");
    const text = servers.text;
    const there = await onDisk();
    if (!mine && there !== null && there !== servers.saved && there !== text) {
      servers.conflict = there;
      simOpen = true;
      if (side !== "data") side = "scenarios";
      return tr("{1} changed on disk. Load it or keep yours.", mocksName);
    }
    const res = await host.writeCompanion(filePath, mocksName, text);
    if (!res.ok) return res.conflict ? tr("{1} changed on disk.", mocksName) : message(res.message);
    servers.markSaved(text);
    return testsFollow();
  }

  /** Tests that name a scenario by its old name get the new one. */
  async function testsFollow(): Promise<string | null> {
    if (!servers.hasRenames) return null;
    const there = scenarioNamesInFile();
    await bench.load();
    if (!bench.broken && bench.names().some((n) => servers.nameNow(n, there) !== n)) {
      const err = await bench.renameScenarios((n) => servers.nameNow(n, there));
      if (err !== null) return err;
    }
    servers.renamesDone();
    return null;
  }
  const scenarioNamesInFile = (): string[] => (parsedServers.ok ? Object.keys(parsedServers.file.scenarios) : []);

  /** The file on the disk instead of what is here; undo brings that back. */
  function loadTheirs(): void {
    const theirs = servers.conflict;
    if (theirs === null) return;
    servers.edit(theirs);
    servers.markSaved(theirs);
    applySoon(0);
  }

  /**
   * Studio added an answer to the mocks file (A-49, A-52): `change` does the same to the scenarios
   * being edited. `saved` is the file as just written, or `null` if it could not be written.
   */
  export function mocksChanged(change: (text: string) => string | null, saved: string | null, now = false): void {
    if (!servers.loaded) return;
    const next = !servers.unsaved && saved !== null ? saved : change(servers.text);
    if (next !== null) servers.edit(next);
    if (saved !== null) servers.markSaved(saved);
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

  function connect(self: FrameWindow, target: () => PostTarget | null): void {
    client?.dispose();
    client = new PreviewClient(self, target, {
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
      onData: (d) => (dataNow = d),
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
      onSize: (size) => (winSize = size),
      onFullscreen: () => win?.fullscreen?.(),
      onFault: (m) => {
        problem = tr("Preview stopped: {1}", m);
        recording = null;
      },
    });
  }

  function setSwitches(to: Switches): void {
    switches = to;
    if (ir && runningVersion !== null) void runCmd({ kind: "switches", rules: switchRules(ir, to) });
  }

  function setNetwork(name: NetworkName): Promise<string | null> {
    network = name;
    return runCmd({ kind: "network", name });
  }

  // In Studio the app runs in the iframe, which comes and goes with this choice.
  let place: PlayIn | null = null;
  $effect.pre(() => {
    const next = playIn;
    if (next === place) return;
    untrack(() => {
      const wasRunning = runningVersion !== null;
      const at = startAt;
      if (wasRunning) {
        client?.stop();
        win?.close();
        win = null;
        runningVersion = null;
        status = null;
      }
      dropLink();
      const first = place === null;
      place = next;
      if (next === "studio") connect(window, () => frame?.contentWindow ?? null);
      // Opening Preview starts the app there. A window opens only when somebody presses Play.
      if (wasRunning || (first && next === "studio" && !readOnly)) {
        startAt = at;
        queueMicrotask(() => void start());
      }
    });
  });

  onDestroy(() => {
    if (flashTimer) clearTimeout(flashTimer);
    clearTimeout(soon);
    client?.stop();
    win?.close();
    dropLink();
  });
</script>

<div class="preview-pane" class:hidden>
  <div class="preview-toolbar">
    <span class="run-state" class:running={runningVersion !== null}>
      <span class="status-dot" aria-hidden="true"></span><span class="run-word">{runningVersion === null ? tr("Not running") : status?.paused ? tr("Paused") : tr("Running")}</span>
    </span>
    {#if win}
      <button class="btn" title={tr("Bring the window of your app to the front")} onclick={() => win?.focus()}><Icon name="window" size={15} /><span class="pt-word">{tr("Show the window")}</span></button>
    {/if}
    {#if status}
      <span class="tb-divider" aria-hidden="true"></span>
      <span class="chip-label">{tr("Screen")}</span>
      <span class="station-chip" data-testid="preview-station">{status.station ?? "-"}</span>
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
    {#if ownWindow}
      <ScreenSizeMenu label={tr("Size of the window")} screens={ALL_SCREENS} current={winSize ? sized(winSize) : playSize} onPick={(b) => onPlaySize?.(b)} />
    {:else}
      <ScreenSizeMenu label={tr("Screen to try it on")} screens={ALL_SCREENS} current={screen} onPick={(b) => (screen = b)} onFree={() => (screen = null)} />
    {/if}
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
    {#if !ownWindow}<button
      class="btn toggle"
      aria-pressed={simOpen}
      aria-label={simOpen ? tr("Hide simulator") : tr("Show simulator")}
      title={simOpen ? tr("Hide simulator") : tr("Show simulator")}
      onclick={() => (simOpen = !simOpen)}><Icon name="panel-right" size={15} /><span class="pt-word">{tr("Simulator")}</span></button>{/if}
  </div>
  {#if problem}<p class="preview-problem" role="alert">{problem}</p>{/if}
  <div class="preview-body" class:sim-closed={!simOpen && !ownWindow} class:live={live !== null} class:tools-only={ownWindow} class:roomy bind:clientWidth={bodyWidth}>
    {#if !ownWindow}<div class="preview-stage" class:sized={screen !== null} bind:clientWidth={stageWidth} bind:clientHeight={stageHeight}>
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
    </div>{/if}
    <aside class="preview-side" hidden={!simOpen && !ownWindow}>
      {#if ownWindow && runningVersion === null}
        <div class="play-first">
          <button class="btn primary big" onclick={() => void play()} disabled={starting || blank}><Icon name="play" size={18} />{tr("Play your app")}</button>
          <p class="muted">{blank ? tr("Put something on the screen first, then try it here.") : tr("It opens in a window of its own, as it will on the client PC. Here you play the scanner, the keys and the servers.")}</p>
        </div>
      {/if}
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
      <div class="side-cols">
      {#if roomy}<div class="side-sim">{@render simulator()}</div>{/if}
      <div class="side-main">
      <div class="side-tabs" role="tablist" aria-label={tr("Preview tools")}>
        {#if !roomy}<button role="tab" aria-selected={side === "simulator"} class:active={side === "simulator"} onclick={() => (side = "simulator")}>{tr("Simulator")}</button>{/if}
        <button role="tab" aria-selected={tab === "scenarios"} class:active={tab === "scenarios"} class:failing={wrongIn(false)} class:switched={switched > 0} title={switched > 0 ? tr("Some requests do something else for now") : undefined} onclick={() => (side = "scenarios")}>{tr("Servers")}</button>
        <button role="tab" aria-selected={side === "data"} class:active={side === "data"} class:failing={wrongIn(true)} onclick={() => (side = "data")}>{tr("Data")}</button>
        <button role="tab" data-guide="tests-tab" aria-selected={side === "tests"} class:active={side === "tests"} class:failing={failedTests > 0} onclick={() => (side = "tests")}>{tr("Tests")}</button>
      </div>
      {#if tab === "simulator"}
        {@render simulator()}
      {:else if side === "tests"}
        <TestsPanel {bench} version={viewVersion} cannotRecord={recording ? tr("A test is being recorded.") : cannotRecord} onRun={(only) => void runTests(only)} onRecord={() => void startRecording()} bind:open={openTest} />
      {:else}
        <ServerSetup
          part={side === "data" ? "data" : "servers"}
          {ir}
          file={servers}
          parsed={parsedServers}
          fileName={mocksName}
          canSave={canSaveMocks}
          running={runningVersion !== null}
          scenario={chosen}
          {calls}
          {findings}
          {dataNow}
          focus={spot}
          {switches}
          onSwitches={setSwitches}
          cannotSwitch={recording ? tr("Not while a test is recorded: add a case instead.") : null}
          usedBy={(s) => bench.tests.filter((t) => t.scenario && servers.nameNow(t.scenario, scenarioNamesInFile()) === s).length}
          onEdit={changeServers}
          onUndo={undoServers}
          onScenario={pickScenario}
          onNext={(endpoint, rule) => void runCmd({ kind: "force", endpoint, rule })}
          onReset={(name) => void runCmd({ kind: "reset_rows", name })}
          onShow={show}
          onSave={() => saveMocks()}
          onKeepMine={() => saveMocks(true)}
          onLoadTheirs={loadTheirs}
        />
      {/if}
      </div>
      </div>
    </aside>
  </div>
</div>

{#snippet simulator()}
  <SimulatorPanel {status} {ir} {network} onNetwork={setNetwork} scenarios={scenarioNames} scenario={chosen} onScenario={pickScenario} run={runCmd} />
{/snippet}

{#if choosingLive}
  <LiveDialog {host} {filePath} apis={liveApis} now={live} onStart={setLive} onClose={() => (choosingLive = false)} />
{/if}
