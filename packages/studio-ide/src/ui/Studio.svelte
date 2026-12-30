<script lang="ts">
  import { errorText, message, studioLanguage, tr, type Catalog } from "../i18n/index.js";
  import Words from "./Words.svelte";
  import Messages from "./Messages.svelte";
  import { rise } from "./motion.js";
  import { tips } from "./tips.js";
  import { onDestroy, tick, untrack } from "svelte";
  import { UNKNOWN_WINDOW, type WindowFrame, type WindowState } from "@gembarq/host-bridge";
  import type { IrApp } from "@gembarq/ir-types";
  import { windowDrag } from "@gembarq/runtime-svelte";
  import { WindowButtons } from "@gembarq/runtime-svelte/svelte";
  import type { DiagnosticView, DiagramStyle, EditCommand, EndpointView, NodeRef, Snapshot, Span, StationView, WidgetView } from "@gembarq/ir-types/edit";
  import { DocumentStore } from "../document/store.js";
  import type { EngineClient } from "../engine/client.js";
  import { createTextView, type TextView } from "../editor/text-view.js";
  import { textHash, type ExternalChange, type SaveResult, type StudioFile, type StudioHost } from "../host.js";
  import { mocksFileName, parseScenarioFile } from "@gembarq/mock-sim";
  import { testsFileName } from "../apptest/file.js";
  import { testApp } from "../apptest/suite.js";
  import { newAppSource, projectSlug, scaffoldProject } from "../model/project.js";
  import NewProjectDialog from "./NewProjectDialog.svelte";
  import ScreenTemplatesDialog from "./ScreenTemplatesDialog.svelte";
  import PatternDialog from "./PatternDialog.svelte";
  import LanguagesDialog from "./LanguagesDialog.svelte";
  import LogFilesDialog from "./LogFilesDialog.svelte";
  import ShortcutsDialog from "./ShortcutsDialog.svelte";
  import AboutDialog from "./AboutDialog.svelte";
  import GuidePanel from "./GuidePanel.svelte";
  import ExplainDialog from "./ExplainDialog.svelte";
  import HelperDialog from "./HelperDialog.svelte";
  import { eventAt, type HelperSettings } from "../model/helper.js";
  import SigningDialog from "./SigningDialog.svelte";
  import { GUIDES, guideById, saveTicked, type GuideAction, type GuideContext } from "../model/guides.js";
  import { eventOf, fillScreen, MAIN_TRIGGER, pieceName, starterAppSource, widgetAutoName, withPieceName } from "../model/starters.js";
  import { appendTemplate, instantiate, type ScreenTemplate } from "../model/templates.js";
  import { clearDraft, draftToOffer, listDrafts, saveDraft, whenLabel, type Draft } from "./drafts.js";
  import { loadDensity, loadDiagramStyle, loadHelper, loadHelperOn, loadStrict, saveDensity, saveDiagramStyle, saveHelper, saveHelperOn, saveStrict, type Density } from "./prefs.js";
  import { loadRecent, saveRecent, withRecent, withoutRecent, type RecentFile } from "./prefs.js";
  import { eachWidget } from "../model/catalog.js";
  import { ALL_SCREENS, widgetParent } from "../model/canvas.js";
  import { copyPiece } from "../model/piece-copy.js";
  import type { Message } from "./messages.js";
  import { ancestorKeys, addableToApp, buildOutline, indexView, selectionAt, type AddTarget, type OutlineItem } from "../model/outline.js";
  import DiagramsPane from "./DiagramsPane.svelte";
  import EventSheet from "./EventSheet.svelte";
  import { setProps } from "../model/set-props.js";
  import Inspector from "./Inspector.svelte";
  import LayoutCanvas from "./LayoutCanvas.svelte";
  import PreviewPane, { type PlayState } from "./PreviewPane.svelte";
  import type { PlayChoices } from "./PlayControls.svelte";
  import Problems from "./Problems.svelte";
  import PublishDialog from "./PublishDialog.svelte";
  import UpdateDialog from "./UpdateDialog.svelte";
  import { Updates } from "./updates.svelte.js";
  import UnsavedDialog, { type UnsavedChoice } from "./UnsavedDialog.svelte";
  import ProjectTree from "./ProjectTree.svelte";
  import WidgetPalette, { type PaletteHandlers } from "./WidgetPalette.svelte";
  import TopBar from "./TopBar.svelte";
  import WelcomeScreen from "./WelcomeScreen.svelte";
  import { splitFileName } from "./files.js";
  import type { StudioApi, StudioExample } from "./api.js";
  import Timeline from "./Timeline.svelte";
  import Icon from "./Icon.svelte";
  import { historyKeyOf, isTextEntry } from "./keys.js";
  import { shownTexts } from "./language.svelte.js";
  import { loadAccent, loadTheme, resolveTheme, saveAccent, saveTheme, systemTheme, type Accent, type Theme, type ThemePref } from "./theme.js";
  import type { LogRow, TraceRow } from "../preview/session.js";
  import type { RanSteps } from "../model/ran.js";
  import { logTarget, logText, traceTarget } from "../model/trace-link.js";
  import type { CallDetail } from "../preview/call-detail.js";
  import { NO_PROBLEMS, placeProblems } from "../model/problems.js";
  import { withVersion, type TestCheck } from "../model/publish-check.js";
  import { addressWords, requestForm, withMockAnswer, withRecorded } from "../model/connections.js";
  import type { ConnectionTool } from "./ConnectionPanel.svelte";
  import ImportDialog from "./ImportDialog.svelte";
  import RecordDialog from "./RecordDialog.svelte";
  import TestRequestDialog from "./TestRequestDialog.svelte";
  import type { RecordedCall } from "../preview/call-detail.js";
  import type { SendStep } from "../model/send.js";
  import ContextMenu from "./ContextMenu.svelte";
  import { keepsOwnMenu, openMenu, type OpenMenu } from "./context-menu.js";
  import { outlineMenu, type OutlineActions } from "./outline-menu.js";
  import ConnectDialog, { type Connected } from "./ConnectDialog.svelte";
  import type { ConnectTarget } from "./connect-target.js";
  import { AssetShelf, setAssetShelf } from "./asset-shelf.svelte.js";
  import { setProblemsCtx } from "./problems-ctx.js";
  import {
    LIMITS,
    fitPanels,
    clamp,
    loadLayout,
    saveLayout,
    showTab,
    toggleBottom,
    viewModeOf,
    withViewMode,
    type BottomTab,
    type ViewMode,
  } from "./layout.js";

  interface Props {
    host: StudioHost;
    engine: EngineClient;
    /** Called once the shell is ready. */
    onReady?: (api: StudioApi) => void;
    /** Called when the window title should change. */
    onTitle?: (title: string) => void;
    /** URL of the Live Preview page (RFC-001 §8.5). */
    previewUrl?: string;
    /** Reference apps offered on the welcome screen (A-33). */
    examples?: readonly StudioExample[];
    /** Studio version, shown in About (A-34). */
    version?: string;
    /** The desktop window, when it has no title bar of its own: the top bar takes its place (A-55). */
    frame?: WindowFrame | undefined;
  }

  let { host, engine, onReady, onTitle, previewUrl = "preview.html", examples = [], version, frame }: Props = $props();

  let store = $state.raw<DocumentStore | null>(null);
  let file = $state.raw<StudioFile | null>(null);
  let snapshot = $state.raw<Snapshot | null>(null);
  /** The text the view in `snapshot` was read from: a view keeps standing while the text has errors. */
  let viewText = $state.raw("");
  let dirty = $state(false);
  /** The text of the made-up servers while it has changes that are not saved (A-73). */
  let unsavedServers = $state<string | null>(null);
  /** Such a text from before Studio closed, to bring back. */
  let restoredServers = $state<string | null>(null);
  /** An unsaved app got servers or tests, which live only here until it is saved. */
  let scratched = $state(false);
  const unsaved = $derived(dirty || (host.writeCompanion !== undefined && (scratched || unsavedServers !== null)));
  let canUndo = $state(false);
  let canRedo = $state(false);
  let selectedPath = $state<string | null>(null);
  let collapsed = $state(new Set<string>());
  let notice = $state.raw<Message | null>(null);
  let conflict = $state.raw<ExternalChange | null>(null);
  let editorHost = $state<HTMLElement | undefined>(undefined);
  let textView: TextView | null = null;
  let unsubscribe: (() => void) | null = null;
  let unwatch: (() => void) | null = null;
  let lineStarts: number[] = [0];
  /** Recently opened files (A-33), newest first. */
  let recent = $state.raw<RecentFile[]>(loadRecent());
  let newProjectOpen = $state(false);
  /**
   * Companion files of a document that is not saved yet (an example's mocks, scenarios saved in
   * Preview). Save As writes them next to the new file.
   */
  let scratch = new Map<string, string>();
  /** PDFs and pictures of that document (A-56), written with it. */
  let scratchAssets = new Map<string, Uint8Array>();
  /** Opened from New app or an example: no file on disk yet, so Save asks where. */
  const untitled = $derived(file !== null && file.path === "");
  const docHost = $derived<StudioHost>(untitled ? scratchHost(host) : host);

  function scratchHost(h: StudioHost): StudioHost {
    const over: Partial<StudioHost> = {
      readCompanion: async (_src, name) => scratch.get(name) ?? null,
      writeCompanion: async (_src, name, text): Promise<SaveResult> => {
        scratch.set(name, text);
        scratched = true;
        return { ok: true, hash: textHash(text) };
      },
      listAssets: async () => [...scratchAssets].map(([path, b]) => ({ path, size: b.length })).sort((a, b) => a.path.localeCompare(b.path)),
      readAsset: async (_src, path) => scratchAssets.get(path) ?? null,
      addAsset: async (_src, path, bytes) => {
        scratchAssets.set(path, bytes);
      },
    };
    return Object.assign(Object.create(h) as StudioHost, over);
  }

  /** PDFs and pictures of the open app (A-56). */
  const shelf = new AssetShelf(() => (file ? { host: docHost, path: file.path } : null));
  setAssetShelf(shelf);
  $effect(() => {
    void [docHost, file?.path];
    void untrack(() => shelf.refresh());
  });

  // --- Crash recovery (A-33) ---------------------------------------------------------------
  /** A kept draft of the open file that differs from the disk, offered for restore. */
  let recovery = $state.raw<Draft | null>(null);
  /** Drafts left from earlier sessions, listed on the welcome screen. */
  const leftDrafts = listDrafts();

  function keepDraft(): void {
    const s = store;
    const f = file;
    if (!s || !f || !unsaved || recovery) return;
    saveDraft({ path: f.path, name: f.name, text: s.text, baseText: s.savedText, ...(unsavedServers !== null ? { servers: unsavedServers } : {}), at: Date.now() });
  }

  // While there are unsaved changes, keep the text (debounced); once saved or clean, drop it.
  $effect(() => {
    const f = file;
    const d = unsaved;
    void snapshot;
    void unsavedServers;
    if (!store || !f || recovery) return;
    if (!d) {
      clearDraft(f);
      return;
    }
    const t = setTimeout(keepDraft, 600);
    return () => clearTimeout(t);
  });

  $effect(() => {
    if (typeof window === "undefined") return;
    window.addEventListener("pagehide", keepDraft);
    return () => window.removeEventListener("pagehide", keepDraft);
  });

  async function restoreDraft(): Promise<void> {
    const d = recovery;
    if (!d || !store) return;
    recovery = null;
    if (d.text !== store.text) await store.replaceText(d.text, tr("Restore unsaved changes"));
    if (d.servers !== undefined) {
      restoredServers = d.servers;
      previewOpened = true;
    }
    notice = { kind: "info", text: tr("Restored unsaved changes to {1}. Undo takes them back out.", d.name) };
  }

  function discardDraft(): void {
    if (recovery) clearDraft(recovery);
    recovery = null;
  }

  /** A draft from the welcome screen: the file it belongs to, or an unsaved copy. */
  async function openDraft(d: Draft): Promise<void> {
    if (d.path !== "" && host.openPath) {
      try {
        await open(await host.openPath(d.path));
        return;
      } catch {
        // The file is gone; the draft still opens as an unsaved copy below.
      }
    }
    await open({ path: "", name: d.name, text: d.baseText });
    recovery = d;
    await restoreDraft();
  }

  function remember(f: StudioFile): void {
    if (f.path === "") return;
    recent = withRecent(recent, f);
    saveRecent(recent);
  }
  /** Visual pane in the middle column; the text view sits below it unless hidden. */
  let pane = $state<"layout" | "events" | "diagrams" | "preview">("layout");
  let publishing = $state(false);
  /** The preview keeps running while another tab is shown, once opened. */
  let previewOpened = $state(false);
  $effect(() => {
    if (pane === "preview") previewOpened = true;
  });
  /** Panel layout (RFC-001 §8.1 shell): sidebars, bottom panel, view mode. Saved per user. */
  let layout = $state(loadLayout());
  $effect(() => saveLayout($state.snapshot(layout)));
  let traceRows = $state.raw<TraceRow[]>([]);
  /** The preview's log lines (A-38). */
  let logRows = $state.raw<LogRow[]>([]);
  /** What calls in the preview sent and got back; kept in memory only (A-50). */
  let callRows = $state.raw<CallDetail[]>([]);
  /** What the last run of each event did in the preview (A-50). */
  let ran = $state.raw<RanSteps | null>(null);
  /** Colour theme (light / dark / follow the OS), applied to `<html data-theme>`. */
  let themePref = $state<ThemePref>(loadTheme());
  let osTheme = $state<Theme>(systemTheme());
  const theme = $derived(resolveTheme(themePref, osTheme));
  $effect(() => {
    if (typeof document !== "undefined") document.documentElement.dataset["theme"] = theme;
  });
  let accent = $state<Accent>(loadAccent());
  $effect(() => {
    if (typeof document !== "undefined") document.documentElement.dataset["accent"] = accent;
  });
  $effect(() => {
    const mq = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: light)") : null;
    if (!mq) return;
    const on = (): void => void (osTheme = mq.matches ? "light" : "dark");
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  });
  // The engine words events, conditions and diagrams, so it needs the language too (A-69). It
  // answers in order: a document opened after this has its words in the new language at once.
  let engineTexts: Catalog | null = null;
  $effect.pre(() => {
    const texts = shownTexts();
    if (texts === engineTexts || (engineTexts === null && studioLanguage() === "en")) return;
    engineTexts = texts;
    void engine.setTexts(texts);
    untrack(() => store?.reword());
  });
  let win = $state.raw<WindowState>(UNKNOWN_WINDOW);
  $effect(() => frame?.watch((s) => (win = s)));
  /** Also on the whole screen: the button there leads out of it (A-80). */
  const hasFrame = $derived(frame !== undefined && win !== UNKNOWN_WINDOW);
  function overTopBar(e: MouseEvent): boolean {
    const t = e.target as Element;
    return t.closest(".topbar") !== null || (t.classList.contains("modal-backdrop") && e.clientY < 48);
  }
  /** Display density (A-33): compact fits more on small factory monitors. */
  let density = $state<Density>(loadDensity());
  /** Strict checks count as errors (A-36). */
  let strict = $state(loadStrict());

  function setStrict(on: boolean): void {
    strict = on;
    saveStrict(on);
    store?.setStrict(on);
  }
  $effect(() => {
    if (typeof document !== "undefined") document.documentElement.dataset["density"] = density;
    queueMicrotask(() => textView?.view.requestMeasure());
  });
  function toggleDensity(): void {
    density = density === "compact" ? "comfortable" : "compact";
    saveDensity(density);
  }

  function setTheme(t: ThemePref): void {
    themePref = t;
    saveTheme(t);
  }
  function setAccent(a: Accent): void {
    accent = a;
    saveAccent(a);
  }
  const previewing = $derived(pane === "preview");
  /** The code editor isn't offered beside the preview; its tab falls back to the timeline (A-39). */
  const bottomTab = $derived<BottomTab>(previewing && layout.bottomTab === "code" ? "timeline" : layout.bottomTab);
  const codeOnly = $derived(layout.codeOnly && !previewing);
  const viewMode = $derived<ViewMode>(viewModeOf(layout));
  const showText = $derived(layout.bottomOpen && bottomTab === "code");
  /** Warnings and errors in the preview's log, counted on the Timeline tab. */
  const logErrors = $derived(logRows.filter((r) => r.level === "error").length);
  const logProblems = $derived(logErrors + logRows.filter((r) => r.level === "warn").length);
  const errorCount = $derived(snapshot?.diagnostics.filter((d) => d.severity !== "warning").length ?? 0);
  const warningCount = $derived((snapshot?.diagnostics.length ?? 0) - errorCount);

  // Entering the preview gives the app the height (A-39): the bottom panel folds to a one-line
  // strip with the log's last line, and opens on a click. Leaving it brings back the code tab
  // and the panel as it was.
  let wasPreviewing = false;
  let bottomBeforePreview: boolean | null = null;
  $effect(() => {
    const now = previewing;
    if (now === wasPreviewing) return;
    wasPreviewing = now;
    const tab = layout.bottomTab;
    if (now) {
      bottomBeforePreview = layout.bottomOpen;
      if (tab !== "timeline") layout.bottomTab = "timeline";
      layout.bottomOpen = false;
    } else {
      if (tab === "timeline") layout.bottomTab = "code";
      // Code is the panel itself, so going there from the preview keeps it open.
      if (bottomBeforePreview !== null && !layout.codeOnly) layout.bottomOpen = bottomBeforePreview;
      bottomBeforePreview = null;
    }
  });

  function setLayout(next: typeof layout): void {
    layout = next;
    queueMicrotask(() => textView?.view.requestMeasure());
  }

  function setViewMode(mode: ViewMode): void {
    if (previewing && mode !== "design") pane = "layout";
    setLayout(withViewMode(layout, mode));
  }

  /** Whether the code showed below the visual pane before Code was opened (A-39). */
  let splitBeforeCode = false;

  /** Code is a place of its own in the top navigation (A-39). */
  function showCode(): void {
    if (codeOnly) return;
    splitBeforeCode = viewMode === "split";
    setViewMode("code");
  }

  /** Primary navigation: leaving Code brings the visual pane back as it was before. */
  function showPane(next: "layout" | "events" | "diagrams" | "preview"): void {
    pane = next;
    if (layout.codeOnly && next !== "preview") setLayout(withViewMode(layout, splitBeforeCode ? "split" : "design"));
  }

  // --- Inspector on demand (A-39) -------------------------------------------------------------
  /** An add form opened from an outline heading's + button. */
  let adding = $state.raw<AddTarget | null>(null);
  /** On Diagrams the Inspector shows only once something is picked there. */
  let diagramInspector = $state(false);
  $effect(() => {
    if (pane !== "diagrams") diagramInspector = false;
  });
  const onDiagrams = $derived(pane === "diagrams" && !codeOnly);
  const inspectorShown = $derived(layout.rightOpen && !previewing && (!onDiagrams || diagramInspector));

  function showInspector(on: boolean): void {
    if (onDiagrams) {
      diagramInspector = on;
      if (on && !layout.rightOpen) setLayout({ ...layout, rightOpen: true });
      return;
    }
    if (layout.rightOpen !== on) setLayout({ ...layout, rightOpen: on });
  }

  /** A click on something to edit: select it and open the Inspector, which then stays open. */
  function pick(path: string): void {
    adding = null;
    select(path);
    showInspector(true);
  }

  // --- Server connections (A-49) ----------------------------------------------------------------
  /** The connection forms on screen; `resolve` when an action list waits for the request. */
  let connecting = $state.raw<{ target: ConnectTarget; sheet?: { locals: readonly string[] | null }; resolve?: (made: Connected | null) => void } | null>(null);

  /** The request window for a step in the Event Sheet: a new request, or the one it sends (A-65). */
  function connectFromSheet(station: StationView | null, change?: { api: string; endpoint: string }): Promise<{ api: string; endpoint: string; step?: SendStep } | null> {
    return new Promise((resolve) => {
      connecting = {
        target: { kind: "request", ...change },
        ...(change ? {} : { sheet: { locals: station ? station.locals.map((f) => f.name) : null } }),
        resolve: (made) => resolve(made?.endpoint ? { api: made.api, endpoint: made.endpoint, ...(made.step ? { step: made.step } : {}) } : null),
      };
    });
  }

  function connected(made: Connected | null): void {
    const c = connecting;
    connecting = null;
    if (c?.resolve) c.resolve(made);
    else if (made) pick(`api:${made.api}${made.endpoint ? `/${made.endpoint}` : ""}`);
  }

  /** The answer pasted into the request form becomes the preview's answer (A-49). */
  async function useSample(key: string, value: unknown): Promise<void> {
    if (!file) return;
    const name = mocksFileName(file.name);
    let saved: string | null = null;
    let why = "";
    try {
      const next = withMockAnswer((await docHost.readCompanion?.(file.path, name)) ?? null, key, value);
      if (next === null) why = tr("{1} has errors. Fix them in Preview", name);
      else {
        const res = docHost.writeCompanion ? await docHost.writeCompanion(file.path, name, next) : null;
        if (res?.ok) saved = next;
        else why = tr("Studio can't write files next to this one here");
      }
    } catch (e) {
      why = errorText(e);
    }
    previewPane?.mocksChanged((t) => withMockAnswer(t, key, value), saved);
    if (saved === null) notice = { kind: "info", text: tr("Your example was read, but not kept as Preview's answer: {1}. Preview makes up an answer instead.", why) };
  }

  // --- Test servers (A-52) ----------------------------------------------------------------------
  const canTest = $derived(typeof docHost.liveRequest === "function" && typeof docHost.testServers === "function");
  /** The test server dialog: for a request of the app, or one still being described (`use`). */
  let testing = $state.raw<{ api: string; endpoint?: EndpointView; use?: (answer: string) => void } | null>(null);
  let importing = $state<string | null>(null);
  let recording = $state.raw<{ call: RecordedCall; path: string; scenarios: readonly string[]; scenario: string } | null>(null);

  function openTool(t: ConnectionTool): void {
    if (t.kind === "import") importing = t.api;
    else if (untitled) notice = { kind: "info", text: tr("Save the app first. A test server belongs to the app's file.") };
    else {
      const endpoint = t.kind === "try" ? view?.apis.find((a) => a.name === t.api)?.endpoints.find((e) => e.name === t.endpoint) : undefined;
      testing = { api: t.api, ...(endpoint ? { endpoint } : {}) };
    }
  }

  /** Runs the app's tests for the checklist before Publish (A-66); `null` when it has none. */
  async function runTests(): Promise<TestCheck | null> {
    if (!store || !file) return null;
    const tests = (await docHost.readCompanion?.(file.path, testsFileName(file.name))) ?? "";
    if (tests.trim() === "") return null;
    await store.settled();
    const mocks = (await docHost.readCompanion?.(file.path, mocksFileName(file.name))) ?? null;
    const r = await testApp(store.client, { name: file.name, source: store.text, mocks, tests });
    if (r.errors[0]) return { total: 0, failed: [], error: r.errors[0] };
    return r.tests.length ? { total: r.tests.length, failed: r.results.filter((t) => !t.ok).map((t) => t.name) } : null;
  }

  async function currentIr(): Promise<IrApp | null> {
    if (!store || !file) return null;
    await store.settled();
    const raw = await store.client.build(store.uri, file.name);
    return raw ? ((JSON.parse(raw) as { ir?: IrApp | null }).ir ?? null) : null;
  }

  /** The test server's answer becomes the example that describes the request. */
  function useAsExample(answer: string): void {
    const t = testing;
    testing = null;
    if (t?.use) t.use(answer);
    else if (t?.endpoint) connecting = { target: { kind: "request", api: t.api, endpoint: t.endpoint.name, answer } };
  }

  /** Shows a test server's answer before it is saved as mock data. */
  async function startRecording(call: RecordedCall | undefined): Promise<void> {
    if (!call || !file) return;
    const running = previewPane?.scenarios();
    let names = running?.names ?? [];
    if (!names.length) {
      const text = (await docHost.readCompanion?.(file.path, mocksFileName(file.name)).catch(() => null)) ?? "";
      const parsed = text ? parseScenarioFile(text) : null;
      names = parsed?.ok ? Object.keys(parsed.file.scenarios) : [];
    }
    if (!names.length) names = ["happy_path"];
    const [api, name] = call.key.split(".");
    const path = view?.apis.find((a) => a.name === api)?.endpoints.find((e) => e.name === name)?.path ?? "";
    testing = null;
    recording = { call, path, scenarios: names, scenario: running?.now ?? names[0]! };
  }

  async function saveRecorded(call: RecordedCall, scenario: string, match: Readonly<Record<string, string>>): Promise<string | null> {
    if (!file) return tr("The app was closed.");
    const name = mocksFileName(file.name);
    if (!docHost.writeCompanion) return tr("Studio can't write files next to this one here.");
    const change = (t: string): string | null => withRecorded(t, scenario, call, match);
    const next = change((await docHost.readCompanion?.(file.path, name)) ?? "");
    if (next === null) return tr("{1} has errors. Fix them in Preview first.", name);
    const res = await docHost.writeCompanion(file.path, name, next);
    if (!res.ok) return res.conflict ? tr("{1} changed on disk.", name) : message(res.message);
    previewPane?.mocksChanged(change, next, true);
    notice = { kind: "info", text: tr("Saved in {1}.", name) };
    return null;
  }

  // --- Right-click menus (A-67) -----------------------------------------------------------------
  /** The menu on screen; one at a time. */
  let menuOpen = $state.raw<OpenMenu | null>(null);

  /** Puts a copy of a piece right after it, with names and values of its own. */
  async function duplicatePiece(w: WidgetView, station: string): Promise<void> {
    const s = store;
    if (!s || readOnly) return;
    await s.settled();
    const now = s.snapshot.view;
    const at = now.stations.find((x) => x.name === station);
    const place = at ? widgetParent(at, w.node.path) : null;
    const piece = at && eachWidget(at.widgets).find((x) => x.node.path === w.node.path);
    if (!at || !place || !piece) return;
    const made = copyPiece(piece, now, at);
    const index = place.index + 1;
    const err = await s.asOneStep(tr("Copy a piece"), async () => {
      let e = await run({ kind: "insert_widget", parent: place.parent?.node ?? at.layout ?? at.node, index, widget: made.widget });
      for (const field of made.fields) e ??= await run({ kind: "upsert_state_field", scope: { station }, field });
      return e;
    });
    if (err) {
      notice = { kind: "error", text: err };
      return;
    }
    const after = s.snapshot.view.stations.find((x) => x.name === station);
    const added = (place.parent ? eachWidget(after?.widgets ?? []).find((x) => x.node.path === place.parent!.node.path)?.children : after?.widgets)?.[index];
    if (added) select(added.node.path);
  }

  async function removeNode(node: NodeRef, what: string): Promise<void> {
    const err = await run({ kind: "delete_node", node });
    notice = err ? { kind: "error", text: err } : { kind: "info", text: tr("Deleted {1}.", what), undo: () => void store?.undo() };
  }

  async function edit(cmd: EditCommand): Promise<void> {
    const err = await run(cmd);
    if (err) notice = { kind: "error", text: err };
  }

  const outlineActions: OutlineActions = {
    get readOnly() { return readOnly; },
    showScreen: (_, path) => {
      showPane("layout");
      pick(path);
    },
    showEvent: openSheetFromDiagram,
    openPieceEvent: (w, station) => {
      canvasStation = station;
      void openPieceEvent(w);
    },
    translate: (find) => (translating = { find }),
    copyPiece: (w, station) => void duplicatePiece(w, station),
    add: startAdd,
    addScreen: () => (templatesOpen = true),
    connect: (target) => (connecting = { target }),
    rename: (path) => {
      pick(path);
      // A panel that is sliding open takes the focus only once it has started to show.
      const enter = (tries: number): void => {
        const name = document.querySelector<HTMLInputElement>(".inspector .rename input");
        name?.focus();
        name?.select();
        if (tries > 0 && document.activeElement !== name) requestAnimationFrame(() => enter(tries - 1));
      };
      void tick().then(() => enter(10));
    },
    move: (node, newParent, index) => void edit({ kind: "move_node", node, newParent, index }),
    showCode: revealFromDiagram,
    remove: (node, what) => void removeNode(node, what),
  };

  function onOutlineMenu(e: MouseEvent, item: OutlineItem): void {
    if (!view) return;
    const row = (e.currentTarget as HTMLElement).querySelector<HTMLElement>(".label");
    const m = openMenu(e, item.label, outlineMenu(item, item.path ? index.get(item.path) : undefined, view, outlineActions), row);
    if (!m) return;
    if (item.path) select(item.path);
    menuOpen = m;
  }

  /** Elsewhere the desktop app shows no menu: the browser's has Reload, which would lose the work. */
  function onOtherContextMenu(e: MouseEvent): void {
    if (host.kind === "tauri" && !keepsOwnMenu(e)) e.preventDefault();
  }

  function startAdd(t: AddTarget): void {
    if (t.what === "server") {
      connecting = { target: { kind: "server" } };
      return;
    }
    adding = t;
    showInspector(true);
  }

  // --- Widget list in the left column (A-39) --------------------------------------------------
  /** Handed over by the Layout Canvas while it shows. */
  let paletteHandlers = $state.raw<PaletteHandlers | null>(null);
  const widgetsShown = $derived(pane === "layout" && !codeOnly && layout.leftTab === "widgets");

  function togglePalette(): void {
    if (layout.leftOpen && layout.leftTab === "widgets") setLayout({ ...layout, leftTab: "outline" });
    else setLayout({ ...layout, leftOpen: true, leftTab: "widgets" });
  }

  function openTab(tab: BottomTab, toggle = false): void {
    setLayout(showTab(layout, tab, toggle));
  }

  /** Drag handle between panels: pointer capture, clamped, saved on release. */
  /** The window, for {@link fitPanels}. */
  let windowWidth = $state(1440);
  let windowHeight = $state(900);
  const panel = $derived(fitPanels(layout, { width: windowWidth, height: windowHeight }, { left: layout.leftOpen, right: inspectorShown }));
  /** A handle is held: the panel follows the pointer at once instead of gliding after it. */
  let sizing = $state(false);

  function startResize(e: PointerEvent, which: "left" | "right" | "bottom"): void {
    if (e.button !== 0) return;
    sizing = true;
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    const y0 = e.clientY;
    const start = panel[which];
    const move = (ev: PointerEvent): void => {
      if (which === "left") layout.leftWidth = clamp(start + ev.clientX - x0, LIMITS.left);
      else if (which === "right") layout.rightWidth = clamp(start - (ev.clientX - x0), LIMITS.right);
      else layout.bottomHeight = clamp(start - (ev.clientY - y0), LIMITS.bottom);
      textView?.view.requestMeasure();
    };
    const up = (): void => {
      sizing = false;
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  }

  /** Arrow keys on a focused handle resize by 16 px. */
  function resizeKey(e: KeyboardEvent, which: "left" | "right" | "bottom"): void {
    const step = e.shiftKey ? 64 : 16;
    const d = e.key === "ArrowRight" || e.key === "ArrowUp" ? step : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -step : 0;
    if (d === 0) return;
    e.preventDefault();
    if (which === "left") layout.leftWidth = clamp(panel.left + d, LIMITS.left);
    else if (which === "right") layout.rightWidth = clamp(panel.right - d, LIMITS.right);
    else layout.bottomHeight = clamp(panel.bottom + d, LIMITS.bottom);
    textView?.view.requestMeasure();
  }
  let canvasStation = $state<string | null>(null);
  /** The part of the app picked in the Event Sheet; null follows {@link shownScope}. */
  let sheetScope = $state<string | null>(null);

  const view = $derived(snapshot?.view ?? null);
  const outline = $derived(view ? buildOutline(view) : []);
  const index = $derived(view ? indexView(view) : new Map());
  // A command may select a statement; the panes select its nearest selectable ancestor.
  const selection = $derived(selectedPath ? (selectionAt(index, selectedPath)?.selection ?? null) : null);
  /** Station a selection belongs to (the canvas and the sheet follow it). */
  const selectionStation = $derived.by((): string | null => {
    if (!selection) return null;
    switch (selection.kind) {
      case "station": return selection.station.name;
      case "widget": return selection.station;
      case "behavior": case "field": case "event":
        return selection.scope === "app" || selection.scope === "global" || selection.scope === "config" ? null : selection.scope;
      default: return null;
    }
  });
  const shownStation = $derived(
    view && (canvasStation === null || !view.stations.some((s) => s.name === canvasStation))
      ? (view.app?.start && view.stations.some((s) => s.name === view.app?.start) ? view.app.start : (view.stations[0]?.name ?? null))
      : canvasStation,
  );

  /** Without a pick the sheet opens where something happens: the app if it has events, else the screen. */
  const shownScope = $derived(sheetScope ?? (view?.events.length || !shownStation ? "app" : `station:${shownStation}`));

  $effect(() => {
    const st = selectionStation;
    if (st) {
      canvasStation = st;
      sheetScope = `station:${st}`;
    } else if (selection?.kind === "event" && selection.scope === "app") {
      sheetScope = "app";
    }
  });
  const readOnly = $derived(snapshot ? !snapshot.parseOk : true);
  const firstError = $derived(snapshot?.diagnostics.find((d) => d.code === "syntax") ?? null);
  /** Problems placed on the nodes the panes draw (A-33); none while the view is stale. */
  const placed = $derived(view && snapshot && !readOnly ? placeProblems(view, snapshot.diagnostics) : NO_PROBLEMS);
  setProblemsCtx({
    get placed() {
      return placed;
    },
    fix: (d, i) => void onFix(d, i),
    reveal: (d) => reveal(d),
    explain: (d) => (explainCode = d.code),
    get canAskHelper() {
      return helperReady ? (d: DiagnosticView) => d.code !== "syntax" && !d.fixits?.length && view !== null && eventAt(view, d.span.from) !== null : undefined;
    },
    askHelper: (d) => {
      const at = view ? eventAt(view, d.span.from) : null;
      if (at) openHelper(at.event.span, at.station, `on ${at.event.triggerSrc}`, tr("Fix this problem: {1}", d.message));
    },
  });
  const title = $derived(`${unsaved ? "● " : ""}${file?.name ?? tr("Untitled")} - Gembarq Studio`);

  $effect(() => {
    onTitle?.(title);
  });

  function computeLines(text: string): void {
    lineStarts = [0];
    for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lineStarts.push(i + 1);
  }

  function lineOf(offset: number): number {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid]! <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  }

  function refreshStatus(s: DocumentStore): void {
    dirty = s.dirty;
    canUndo = s.canUndo;
    canRedo = s.canRedo;
  }

  async function open(f: StudioFile, companions: Readonly<Record<string, string>> = {}, assets: Readonly<Record<string, Uint8Array>> = {}): Promise<void> {
    // The engine knows a document by its address: opening the same file again must wait until the
    // old copy is closed, or that would close the new one.
    await teardown();
    scratch = new Map(Object.entries(companions));
    scratchAssets = new Map(Object.entries(assets));
    const uri = f.path === "" ? `file:///untitled/${encodeURI(f.name)}` : `file:///${encodeURI(f.path.replace(/\\/g, "/").replace(/^\//, ""))}`;
    const s = await DocumentStore.open(engine, uri, f.text, { strict });
    store = s;
    file = f;
    snapshot = s.snapshot;
    viewText = s.text;
    selectedPath = null;
    canvasStation = null;
    sheetScope = null;
    askActions = null;
    collapsed = new Set(["group:types", "group:config"]);
    conflict = null;
    unsavedServers = null;
    restoredServers = null;
    scratched = false;
    computeLines(s.text);
    refreshStatus(s);
    unsubscribe = s.subscribe((e) => {
      if (e.type === "snapshot") {
        if (e.snapshot.parseOk) viewText = s.text;
        snapshot = e.snapshot;
        computeLines(s.text);
      } else if (e.type === "text" && e.change.select) {
        selectedPath = e.change.select.path;
        adding = null;
      }
      refreshStatus(s);
    });
    if (f.path !== "") unwatch = host.watch(f.path, onExternalChange);
    remember(f);
    recovery = draftToOffer(f);
  }

  async function teardown(): Promise<void> {
    unwatch?.();
    unwatch = null;
    unsubscribe?.();
    unsubscribe = null;
    await store?.close().catch(() => undefined);
  }

  onDestroy(() => void teardown());

  // Mount the text view whenever a document is open.
  $effect(() => {
    const s = store;
    const el = editorHost;
    // Its own words are read once, so another language gets a new editor.
    void studioLanguage();
    if (!s || !el) return;
    const tv = createTextView({
      parent: el,
      store: s,
      onCursor: (at) => void followCursor(s, at),
      onError: (m) => (notice = { kind: "error", text: message(m) }),
    });
    textView = tv;
    return () => {
      tv.destroy();
      if (textView === tv) textView = null;
    };
  });

  async function followCursor(s: DocumentStore, at: number): Promise<void> {
    if (s.busy) await s.settled();
    const node = await s.client.nodeAt(s.uri, at);
    if (!node || s !== store) return;
    const hit = selectionAt(index, node.path);
    if (hit) select(hit.path, false);
  }

  function select(path: string, reveal = true): void {
    selectedPath = path;
    const keys = ancestorKeys(outline, path);
    if (keys.some((k) => collapsed.has(k))) {
      const next = new Set(collapsed);
      for (const k of keys) next.delete(k);
      collapsed = next;
    }
    if (reveal && showText) {
      const sel = selectionAt(index, path)?.selection;
      const span = sel && spanOf(sel);
      if (span) textView?.reveal(span, false);
    }
  }

  function spanOf(sel: NonNullable<typeof selection>) {
    switch (sel.kind) {
      case "widget": return sel.widget.span;
      case "behavior": return sel.behavior.span;
      case "field": return sel.field.span;
      case "station": return sel.station.span;
      case "event": return sel.event.span;
      default: return sel.span;
    }
  }

  /** A Timeline row was clicked: show its handler (Events) or the thing it names (Layout). */
  function jumpFromTrace(path: string): void {
    const sel = selectionAt(index, path)?.selection;
    // Leaving the preview this way keeps the timeline open below.
    wasPreviewing = false;
    bottomBeforePreview = null;
    pane = sel?.kind === "event" ? "events" : "layout";
    if (layout.codeOnly) setLayout(withViewMode(layout, "split"));
    pick(path);
  }

  /** The running preview, for the Event Sheet's ▶ (A-41). */
  let previewPane = $state<{
    play: (at?: string) => Promise<string | null>;
    togglePause: () => void;
    stopApp: () => void;
    showCase: (call: CallDetail) => void;
    saveServers: () => Promise<string | null>;
    serversToMove: () => string | null;
    serversMoved: (text: string) => void;
    runEvent: (scope: string | null, index: number, values: readonly string[]) => Promise<string | null>;
    mocksChanged: (change: (text: string) => string | null, saved: string | null, now?: boolean) => void;
    scenarios: () => { names: readonly string[]; now: string } | null;
  } | undefined>(undefined);

  /** What the app that Play started is doing (A-71). */
  let playState = $state<PlayState>("stopped");
  const playChoices = $derived<PlayChoices>({
    where: layout.playIn,
    size: ALL_SCREENS.find((x) => x.width === layout.playWidth && x.height === layout.playHeight) ?? { id: "own", label: `${layout.playWidth} × ${layout.playHeight}`, width: layout.playWidth, height: layout.playHeight },
    onTop: layout.playOnTop,
  });
  function setPlayChoices(c: PlayChoices): void {
    setLayout({ ...layout, playIn: c.where, playWidth: c.size.width, playHeight: c.size.height, playOnTop: c.onTop });
  }

  /** The preview that runs the app. It is shown only when the app plays inside Studio. */
  async function previewForPlay(): Promise<typeof previewPane> {
    previewOpened = true;
    if (layout.playIn === "studio") showPane("preview");
    await tick();
    return previewPane;
  }

  /** Play (F5), or **Play this screen** with `at` (F6), from anywhere in Studio (A-71). */
  async function play(at?: string): Promise<void> {
    if (!store) return;
    if (view?.stations.every((x) => x.widgets.length === 0)) {
      notice = { kind: "info", text: tr("Put something on the screen first, then play it.") };
      return;
    }
    const pp = await previewForPlay();
    const err = await pp?.play(at);
    // Preview shows it itself.
    if (err && !previewing) notice = { kind: "error", text: err };
  }

  /** Timeline → **Change this answer** (A-72). */
  async function showCase(call: CallDetail): Promise<void> {
    showPane("preview");
    await tick();
    previewPane?.showCase(call);
  }

  /** ▶ on an Event Sheet row: show the preview and run that event there (A-41). */
  async function runFromSheet(scope: string | null, index: number, values: string[]): Promise<void> {
    const pp = await previewForPlay();
    if (!pp) return;
    const err = await pp.runEvent(scope, index, values);
    if (err) notice = { kind: err.startsWith("It did not run") ? "info" : "error", text: err };
  }

  /** A diagram box was clicked: select what it stands for (A-35). */
  function selectFromDiagram(path: string): void {
    const hit = selectionAt(index, path);
    if (hit) pick(hit.path);
  }

  /** Whether a path is an event or a step inside one (it has a row in the Event Sheet). */
  function inSheet(path: string): boolean {
    return selectionAt(index, path)?.selection.kind === "event";
  }

  /** A diagram box was opened: show its row in the Event Sheet (A-41). */
  function openSheetFromDiagram(path: string): void {
    if (layout.codeOnly) setLayout(withViewMode(layout, "split"));
    showPane("events");
    pick(path);
  }

  /** A diagram box was opened: show its code below the diagram. */
  function revealFromDiagram(span: Span): void {
    if (layout.codeOnly) setLayout(withViewMode(layout, "split"));
    if (!showText) openTab("code");
    queueMicrotask(() => textView?.reveal(span));
  }

  function onSelectItem(item: OutlineItem): void {
    if (item.path) pick(item.path);
  }

  function onToggle(key: string): void {
    const next = new Set(collapsed);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    collapsed = next;
  }

  async function run(cmd: EditCommand): Promise<string | null> {
    if (!store) return tr("No document is open");
    // Panes may hold node refs in reactive state; the worker needs plain objects.
    const res = await store.command($state.snapshot(cmd) as EditCommand);
    if (res.ok) {
      notice = null;
      return null;
    }
    return res.reason === "stale_version" ? tr("The text changed meanwhile; try again.") : message(res.message);
  }

  async function onFix(d: DiagnosticView, i: number): Promise<void> {
    const err = await run({ kind: "apply_fixit", diagnostic: d.id, fixIndex: i });
    if (err) notice = { kind: "error", text: err };
  }

  function reveal(d: DiagnosticView): void {
    if (previewing) pane = "layout";
    if (!showText) openTab("code");
    queueMicrotask(() => textView?.reveal(d.span));
  }

  // --- Files ------------------------------------------------------------------------------

  async function doOpen(): Promise<void> {
    if (!(await confirmLeave(tr("open another file")))) return;
    const f = await host.openDialog();
    if (f) await open(f);
  }

  /** A blank one-station app, not saved yet (A-33). */
  async function newBlank(name = "New App"): Promise<void> {
    if (!(await confirmLeave(tr("start a new app")))) return;
    newProjectOpen = false;
    await open({ path: "", name: `${projectSlug(name) || "new-app"}.gembarq`, text: newAppSource(name) });
  }

  /** New project folder (A-33). Resolves to an error message for the dialog, or `null`. */
  async function createProject(name: string, aiGuide: boolean): Promise<string | null> {
    if (!host.createProject) return tr("This host cannot create folders.");
    if (!(await confirmLeave(tr("create a project")))) return null;
    const sc = scaffoldProject(name, { aiGuide });
    try {
      const f = await host.createProject({ folder: sc.folder, files: sc.files, main: sc.main });
      if (!f) return null;
      newProjectOpen = false;
      await open(f);
      notice = { kind: "info", text: tr("Created the project folder {1}. Run git init there to version it.", sc.folder) };
      return null;
    } catch (e) {
      return errorText(e);
    }
  }

  async function openExample(ex: StudioExample): Promise<void> {
    if (!(await confirmLeave(tr("open an example")))) return;
    const { source, mocks, tests, assets } = await ex.load();
    const name = `${ex.id}.gembarq`;
    await open({ path: "", name, text: source }, { ...(mocks ? { [mocksFileName(name)]: mocks } : {}), ...(tests ? { [testsFileName(name)]: tests } : {}) }, assets);
    notice = { kind: "info", text: tr("{1} is open as a copy. Save keeps it as your own file.", ex.title) };
  }

  async function openRecent(r: RecentFile): Promise<void> {
    if (!host.openPath) return;
    if (!(await confirmLeave(tr("open another file")))) return;
    try {
      await open(await host.openPath(r.path));
    } catch {
      forgetRecent(r.path);
      notice = { kind: "error", text: tr("{1} is no longer at {2}. It was removed from Recent.", r.name, r.path) };
    }
  }

  function forgetRecent(path: string): void {
    recent = withoutRecent(recent, path);
    saveRecent(recent);
  }

  // In a browser tab, closing or reloading with unsaved changes gets the browser's own warning.
  $effect(() => {
    if (!unsaved || host.kind === "tauri" || typeof window === "undefined") return;
    const warn = (e: BeforeUnloadEvent): void => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  });

  /** The unsaved-changes question on screen, if any (A-32). */
  let unsavedAsk = $state.raw<{ action: string; resolve: (c: UnsavedChoice) => void } | null>(null);

  /** Before leaving the document: Save / Don't save / Cancel. `true` when it is fine to go on. */
  async function confirmLeave(action: string): Promise<boolean> {
    if (!store || !unsaved) return true;
    unsavedAsk?.resolve("cancel");
    const choice = await new Promise<UnsavedChoice>((resolve) => (unsavedAsk = { action, resolve }));
    if (choice === "cancel") return false;
    if (choice === "save") return save();
    if (file) clearDraft(file);
    return true;
  }

  function answerUnsaved(choice: UnsavedChoice): void {
    const ask = unsavedAsk;
    unsavedAsk = null;
    ask?.resolve(choice);
  }

  async function save(): Promise<boolean> {
    if (!store || !file) return false;
    if (file.path === "") return saveAs();
    const s = store;
    await s.settled();
    const text = s.text;
    const res = await host.save(file.path, text, file.hash);
    if (res.ok) {
      s.markSaved(text);
      file = { ...file, text, hash: res.hash };
      conflict = null;
      const servers = await previewPane?.saveServers();
      notice = servers ? { kind: "error", text: servers } : { kind: "info", text: tr("Saved {1}", file.name) };
      return !servers;
    }
    if (res.conflict) {
      conflict = { text: res.diskText, hash: res.diskHash };
      notice = { kind: "error", text: tr("{1} changed on disk. Reload it or keep your version.", file.name) };
    } else {
      notice = { kind: "error", text: tr("Could not save: {1}", message(res.message)) };
    }
    return false;
  }

  /**
   * Help → Export docs (A-35): saves the file (docs describe what is on disk, so
   * `gembarq-c doc --check` agrees), then writes the pages `gembarq-c doc` would into `docs/`
   * next to it. Hand-written files there are kept.
   */
  async function exportDocs(): Promise<void> {
    if (!store || !file || !host.writeDocs) return;
    if ((file.path === "" || unsaved) && !(await save())) return;
    const s = store;
    const f = file;
    try {
      await s.settled();
      const mocks = (await host.readCompanion?.(f.path, mocksFileName(f.name))) ?? undefined;
      const tests = (await host.readCompanion?.(f.path, testsFileName(f.name))) ?? undefined;
      if (snapshot?.diagnostics.some((d) => d.code === "syntax")) {
        notice = { kind: "error", text: tr("Fix the syntax errors first, then export the docs again.") };
        return;
      }
      const pages = await s.client.docs(s.uri, f.name, { mocks, tests }, diagramStyle);
      if (!pages) return;
      const dir = await host.writeDocs(f.path, pages);
      notice = { kind: "info", text: tr("Wrote {1} docs pages to {2}. Commit them with the source.", pages.length, dir) };
    } catch (e) {
      notice = { kind: "error", text: tr("Could not write the docs: {1}", errorText(e)) };
    }
  }

  async function saveAs(): Promise<boolean> {
    if (!store || !file) return false;
    await store.settled();
    const text = store.text;
    const wasUntitled = file.path === "";
    const before = file;
    const servers = previewPane?.serversToMove() ?? null;
    const f = await host.saveAs(text, file.name);
    if (!f) return false;
    if (before.path !== f.path) clearDraft(before);
    store.markSaved(text);
    unwatch?.();
    file = f;
    unwatch = host.watch(f.path, onExternalChange);
    remember(f);
    // An example's mocks and tests (or those saved in Preview) go next to the new file.
    // Under another name, the app takes its servers and tests along (A-73).
    const along = wasUntitled ? new Map(scratch) : new Map<string, string>();
    if (!wasUntitled && before.path !== f.path) {
      for (const nameOf of [mocksFileName, testsFileName]) {
        const body = await host.readCompanion?.(before.path, nameOf(before.name)).catch(() => null);
        if (body != null) along.set(nameOf(before.name), body);
      }
    }
    if (servers !== null) along.set(mocksFileName(before.name), servers);
    if (host.writeCompanion) {
      for (const [name, body] of along) {
        const target = name.endsWith(".mocks.json") ? mocksFileName(f.name) : name.endsWith(".tests.json") ? testsFileName(f.name) : name;
        await host.writeCompanion(f.path, target, body);
      }
      if (servers !== null) previewPane?.serversMoved(servers);
    }
    scratch = new Map();
    scratched = false;
    const lost = wasUntitled ? await saveScratchAssets(f.path) : [];
    void shelf.refresh();
    notice = lost.length > 0 ? { kind: "error", text: tr("Saved {1}, but not its files: {2}", f.name, lost.join("; ")) } : { kind: "info", text: tr("Saved {1}", f.name) };
    return true;
  }

  /** Copies the PDFs and pictures of an app saved for the first time next to it (A-56). */
  async function saveScratchAssets(path: string): Promise<string[]> {
    const lost: string[] = [];
    const there = scratchAssets.size > 0 ? ((await host.listAssets?.(path).catch(() => null)) ?? []) : [];
    for (const [name, bytes] of scratchAssets) {
      // A file of that name in the folder stays; it is most likely the same one.
      if (there.some((f) => f.path === name)) continue;
      try {
        if (!host.addAsset) throw new Error(tr("files can't be added here"));
        await host.addAsset(path, name, bytes);
      } catch (e) {
        lost.push(`${name} (${errorText(e)})`);
      }
    }
    scratchAssets = new Map();
    return lost;
  }

  /** External edits (VS Code, `git pull`) go through the store as one undoable step (§8.4). */
  async function onExternalChange(change: ExternalChange): Promise<void> {
    const s = store;
    if (!s || !file) return;
    if (change.text === s.savedText) return;
    if (s.dirty) {
      conflict = change;
      notice = { kind: "error", text: tr("{1} changed on disk while you have unsaved changes.", file.name) };
      return;
    }
    await reloadFrom(change);
  }

  async function reloadFrom(change: ExternalChange): Promise<void> {
    const s = store;
    if (!s || !file) return;
    const cursor = textView?.view.state.selection.main.head;
    const next = await s.reload(change.text, cursor);
    s.markSaved(change.text);
    file = { ...file, text: change.text, hash: change.hash };
    conflict = null;
    if (next !== undefined) textView?.setCursor(next);
    notice = { kind: "info", text: tr("Reloaded {1} from disk", file.name) };
  }

  function keepMine(): void {
    if (!file || !conflict) return;
    // The next save overwrites the disk version on purpose.
    file = { ...file, hash: conflict.hash };
    conflict = null;
    notice = null;
  }

  let templatesOpen = $state(false);
  let shortcutsOpen = $state(false);
  let patternOpen = $state(false);
  let logFilesOpen = $state(false);
  /** The Languages window (A-68), and the language it showed last. */
  let translating = $state.raw<{ readonly find: string } | null>(null);
  let translatedInto = $state<string | null>(null);

  // --- Help, guides and signing setup (A-34) ---
  let helpOpen = $state(false);
  let aboutOpen = $state(false);
  /** Code shown in the explain dialog (A-36). */
  let explainCode = $state<string | null>(null);

  // --- Helper (A-36) ---
  interface HelperTarget {
    readonly text: string;
    readonly span: Span;
    readonly station: string | null;
    readonly label: string;
    readonly request: string;
  }
  let helper = $state.raw<HelperTarget | null>(null);
  let helperSettings = $state<HelperSettings>(loadHelper());
  /** How diagrams and exported docs are drawn (A-37). */
  let diagramStyle = $state<DiagramStyle>(loadDiagramStyle());
  /** Off by default (A-51): nothing about AI shows until the author turns it on in About. */
  let helperOn = $state(loadHelperOn());
  /** The helper needs a host that can reach a model server and a file that parses. */
  const helperReady = $derived(helperOn && typeof host.chat === "function" && store !== null && !readOnly);

  function openHelper(span: Span, station: string | null, label: string, request = ""): void {
    if (!store || !helperReady) return;
    helper = { text: store.text, span, station, label, request };
  }

  async function checkCandidate(text: string): Promise<readonly DiagnosticView[]> {
    const s = await engine.open("helper:check", text);
    await engine.close("helper:check").catch(() => false);
    return s.diagnostics;
  }

  async function applyHelper(text: string): Promise<string | null> {
    if (!store || !helper) return tr("The file is closed.");
    if (store.text !== helper.text) return tr("The file changed while the helper worked. Ask again.");
    await store.replaceText(text, "Helper");
    return null;
  }
  let signingOpen = $state(false);
  /** Publish was open when signing setup started from it: reopen it (with fresh keys) after. */
  let reopenPublish = $state(false);
  let guideId = $state<string | null>(null);
  const guide = $derived(guideId ? (guideById(guideId) ?? null) : null);
  let visited = $state.raw<ReadonlySet<string>>(new Set());
  let keyCount = $state(0);
  let trustSaved = $state(false);
  let published = $state(false);
  let guideMocks = $state<string | null>(null);

  $effect(() => {
    if (!store) return;
    const seen = [pane, ...(viewMode === "design" ? [] : ["code"])].filter((x) => !visited.has(x));
    if (seen.length > 0) visited = new Set([...visited, ...seen]);
  });

  // The mock-answer check reads the mocks file when the guide opens and whenever the pane changes
  // (scenarios are edited in Preview).
  $effect(() => {
    if (!guideId || !file) return;
    void pane;
    const path = file.path;
    const name = file.name;
    void (async () => {
      try {
        guideMocks = (await docHost.readCompanion?.(path, mocksFileName(name))) ?? null;
      } catch {
        guideMocks = null;
      }
    })();
  });

  async function countKeys(): Promise<void> {
    try {
      keyCount = (await host.signingKeys?.())?.length ?? 0;
    } catch {
      keyCount = 0;
    }
  }
  void countKeys();

  /** An event ran in Preview since the guide started; later edits hide the marks, not this. */
  let hasRun = $state(false);
  $effect(() => {
    if (ran?.events.size) hasRun = true;
  });

  const guideCtx = $derived<GuideContext>({
    view,
    hasDoc: store !== null,
    saved: store !== null && !untitled && !dirty,
    errors: errorCount,
    visited,
    mocks: guideMocks,
    keys: keyCount,
    trustSaved,
    published,
    ran: hasRun,
  });

  function startGuide(id: string): void {
    guideId = id;
    hasRun = false;
    visited = new Set(store ? [pane] : []);
  }

  // --- Easy starts (A-53) ---
  /** The start page's big button: a blank app with the guide that shows where to click. */
  async function firstApp(): Promise<void> {
    await newBlank("My first app");
    if (!store) return;
    saveTicked("first_app", new Set());
    startGuide("first_app");
  }

  /** A new app that opens on a ready-made screen. */
  async function newFromTemplate(t: ScreenTemplate): Promise<void> {
    if (!(await confirmLeave(tr("start a new app")))) return;
    await open({ path: "", name: `${projectSlug(t.app)}.gembarq`, text: starterAppSource(t) });
    pane = "layout";
    notice = { kind: "info", text: tr("{1} is ready. Open Preview to try it, or click anything on the screen to change it.", t.title) };
  }

  /** Puts a ready-made screen in the place of the blank one being shown. */
  async function fillBlank(t: ScreenTemplate): Promise<void> {
    const s = store;
    const station = view?.stations.find((x) => x.name === shownStation);
    if (!s || !view || !station || readOnly) return;
    await s.settled();
    await s.replaceText(fillScreen(s.text, view, station, t), tr("Fill the screen with {1}", t.title));
  }

  /** Auto-names an unnamed widget so an event action can target it, returning its new id. */
  async function nameWidgetForEvent(w: WidgetView): Promise<string | null> {
    const s = store;
    const at = shownStation;
    if (!s || !at || readOnly) return null;
    await s.settled();
    const st = s.snapshot.view.stations.find((x) => x.name === at);
    if (!st) return null;
    if (w.id) return w.id;
    const name = widgetAutoName(w, s.snapshot.view, st);
    await s.replaceText(withPieceName(s.text, w, name), tr("Name it"));
    return name;
  }

  /**
   * "When pressed…" on a piece: shows its event. A new one is added first, and asks for its
   * action right away. The piece gets a name if it has none, since events find it by name.
   */
  async function openPieceEvent(w: WidgetView): Promise<void> {
    const s = store;
    const at = shownStation;
    const main = MAIN_TRIGGER[w.kind];
    if (!s || !at || !main || readOnly) return;
    const now = (): StationView | undefined => s.snapshot.view.stations.find((x) => x.name === at);
    await s.settled();
    let found = now() ? eventOf(now()!, w) : null;
    const isNew = !found;
    if (!found) {
      let name = w.id ?? null;
      const err = await s.asOneStep(tr("Add what happens {1}", main.label.replace("…", "").toLowerCase()), async () => {
        const st = now();
        if (!st) return tr("This screen is gone.");
        if (!name) {
          name = pieceName(w.kind, s.snapshot.view, st) ?? w.kind.toLowerCase();
          await s.replaceText(withPieceName(s.text, w, name), tr("Name it"));
        }
        return run({ kind: "insert_event", scope: { station: at }, index: st.events.length, event: { triggerSrc: `${name}.${main.trigger}${main.binders}`, body: [] } });
      });
      if (err) {
        notice = { kind: "error", text: err };
        return;
      }
      found = now()?.events.at(-1) ?? null;
    }
    if (!found) return;
    sheetScope = `station:${at}`;
    showPane("events");
    select(found.node.path);
    if (isNew) askActions = found.node.path;
  }
  /** The event whose list of actions the sheet opens next. */
  let askActions = $state<string | null>(null);

  function openSigning(fromPublish = false): void {
    reopenPublish = fromPublish;
    publishing = false;
    signingOpen = true;
  }

  function closeSigning(): void {
    signingOpen = false;
    void countKeys();
    if (reopenPublish && store) publishing = true;
    reopenPublish = false;
  }

  function runGuideAction(a: GuideAction): void {
    const needDoc = (): boolean => {
      if (store) return true;
      notice = { kind: "info", text: tr("Open or create an app first.") };
      return false;
    };
    if (a.startsWith("example:")) {
      const ex = examples.find((x) => x.id === a.slice("example:".length));
      if (ex) void openExample(ex);
      else notice = { kind: "info", text: tr("That example is not available here.") };
      return;
    }
    switch (a) {
      case "new-project":
        newProjectOpen = true;
        break;
      case "add-screen":
        if (needDoc()) {
          if (readOnly) notice = { kind: "error", text: tr("Fix the errors in Problems first.") };
          else templatesOpen = true;
        }
        break;
      case "show-layout":
      case "show-events":
      case "show-preview":
        if (needDoc()) showPane(a.slice(5) as "layout" | "events" | "diagrams" | "preview");
        break;
      case "show-code":
        if (needDoc() && viewMode === "design") setViewMode("split");
        break;
      case "save":
        if (needDoc()) void save();
        break;
      case "publish":
        if (needDoc()) publishing = true;
        break;
      case "signing":
        openSigning();
        break;
      case "pattern":
        patternOpen = true;
        break;
      case "log-files":
        logFilesOpen = true;
        break;
      case "languages":
        if (needDoc()) translating = { find: "" };
        break;
      case "shortcuts":
        shortcutsOpen = true;
        break;
    }
  }

  /** Appends a whole working station (A-33) as one undoable step and shows it. */
  async function addScreen(t: ScreenTemplate): Promise<void> {
    templatesOpen = false;
    const s = store;
    if (!s || !view || readOnly) return;
    await s.settled();
    const { source, station } = instantiate(t, view);
    await s.replaceText(appendTemplate(s.text, source), tr("Add {1}", t.title));
    canvasStation = station;
    sheetScope = `station:${station}`;
    showPane("layout");
    notice = { kind: "info", text: tr("Added the {1} screen ({2}).", station, t.title) };
  }

  /** The checklist's Bump button: one undoable edit of the app header (A-33). */
  async function bumpVersion(version: string): Promise<void> {
    const s = store;
    const app = view?.app;
    if (!s || !app) return;
    await s.settled();
    const next = withVersion(s.text, app.span.from, version);
    if (next === null) notice = { kind: "error", text: tr("Could not find the version in the app header.") };
    else await s.replaceText(next, tr("Version {1}", version));
  }

  async function format(): Promise<void> {
    const res = await store?.format();
    if (res && !res.ok) notice = { kind: "error", text: message(res.message) };
  }

  function onKeydown(e: KeyboardEvent): void {
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === "F1" && !mod && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      helpOpen = !helpOpen;
      return;
    }
    // The whole screen without borders (A-80); a browser does this by itself.
    if (e.key === "F11" && frame && !mod && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      if (!e.repeat) frame.setFullscreen(!win.fullscreen);
      return;
    }
    if (store && !mod && !e.altKey && !e.shiftKey && ["F5", "F6", "F7", "F8"].includes(e.key)) {
      // Also keeps the browser from loading Studio again (F5).
      e.preventDefault();
      if (e.repeat) return;
      if (e.key === "F5") void play();
      else if (e.key === "F6") void play(shownStation ?? undefined);
      else if (e.key === "F7") previewPane?.togglePause();
      else previewPane?.stopApp();
      return;
    }
    if (!mod) return;
    const k = e.key.toLowerCase();
    if (k === "/" && !e.altKey) {
      e.preventDefault();
      shortcutsOpen = !shortcutsOpen;
      return;
    }
    const history = historyKeyOf(e);
    if (history) {
      // The code editor handles these keys itself; a field being typed in keeps its own undo.
      if (!store || e.defaultPrevented || isTextEntry(e.target)) return;
      e.preventDefault();
      if (history === "undo") void store.undo();
      else void store.redo();
      return;
    }
    if (store && k === "b" && !e.shiftKey) {
      e.preventDefault();
      if (e.altKey) showInspector(!inspectorShown);
      else setLayout({ ...layout, leftOpen: !layout.leftOpen });
    } else if (store && k === "j" && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      setLayout(toggleBottom(layout));
    } else if (k === "s") {
      e.preventDefault();
      if (e.shiftKey) void saveAs();
      else void save();
    } else if (k === "o") {
      e.preventDefault();
      void doOpen();
    }
  }

  const api: StudioApi = {
    get store() {
      return store;
    },
    get file() {
      return file;
    },
    open,
    save,
    select: (p) => pick(p),
    confirmClose: () => confirmLeave(tr("close Studio")),
  };

  // Updates of Studio itself (A-77).
  const updates = untrack(() => (host.updates ? new Updates(host.updates) : null));
  $effect(() => updates?.watch());

  /** Unsaved changes first; then Studio closes and the new one opens with the same app. */
  async function installUpdate(): Promise<void> {
    if (!updates || !(await confirmLeave(tr("update Studio")))) return;
    await updates.install(version ?? "", file?.path ?? "");
  }

  /** After an update: says how it went and gives the app back that was open. */
  async function afterUpdate(): Promise<StudioFile | null> {
    const last = updates?.prefs.pending;
    if (!updates || !last) return null;
    updates.set({ pending: null });
    const same = last.from === version;
    notice = same ? { kind: "error", text: tr("Studio was not updated. It is still version {1}.", last.from) } : { kind: "info", text: tr("Studio is updated to version {1}.", version ?? last.to) };
    return last.file !== "" && host.openPath ? host.openPath(last.file).catch(() => null) : null;
  }

  async function start(): Promise<void> {
    try {
      const f = (await afterUpdate()) ?? (await host.initialFile());
      if (f) await open(f);
    } catch (e) {
      notice = { kind: "error", text: tr("Could not open file: {1}", errorText(e)) };
    }
    onReady?.(api);
  }

  void start();
</script>

<svelte:window onkeydown={onKeydown} bind:innerWidth={windowWidth} bind:innerHeight={windowHeight} />

<!-- The top bar moves the window; so does its strip above an open dialog. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="studio"
  class:has-doc={store !== null}
  class:framed={hasFrame}
  class:away={frame && !win.focused}
  class:edged={frame?.edge === "page" && !win.maximized && !win.fullscreen}
  use:tips
  use:windowDrag={{ frame, where: overTopBar }}
  oncontextmenu={onOtherContextMenu}
>
  <TopBar
    hasDoc={store !== null}
    fileName={file?.name}
    filePath={file?.path}
    {untitled}
    dirty={unsaved}
    canFormat={store !== null && !readOnly}
    recent={host.openPath ? recent.filter((r) => r.path !== file?.path) : []}
    {canUndo}
    {canRedo}
    undoTitle={store?.undoTitle}
    redoTitle={store?.redoTitle}
    {pane}
    {codeOnly}
    {previewing}
    {playState}
    {playChoices}
    playScreen={shownStation}
    canStayOnTop={host.kind === "tauri"}
    onPlay={() => void play()}
    onPlayScreen={() => void play(shownStation ?? undefined)}
    onPause={() => previewPane?.togglePause()}
    onStop={() => previewPane?.stopApp()}
    onPlayChoices={setPlayChoices}
    {viewMode}
    {themePref}
    {theme}
    {accent}
    guides={GUIDES}
    {examples}
    bind:helpOpen
    onNewProject={() => (newProjectOpen = true)}
    onNewApp={() => void newBlank()}
    onOpen={() => void doOpen()}
    onOpenRecent={(r) => void openRecent(r)}
    onSave={() => void save()}
    onSaveAs={() => void saveAs()}
    onLanguages={() => (translating = { find: "" })}
    onDocs={store && host.writeDocs ? () => void exportDocs() : undefined}
    onFormat={() => void format()}
    onUndo={() => store?.undo()}
    onRedo={() => store?.redo()}
    onPane={showPane}
    onCode={showCode}
    onViewMode={setViewMode}
    onTheme={setTheme}
    onAccent={setAccent}
    onStudioSize={host.studioSize?.bind(host)}
    onGuide={startGuide}
    onSigning={() => openSigning()}
    onShortcuts={() => (shortcutsOpen = true)}
    onPattern={() => (patternOpen = true)}
    onLogFiles={() => (logFilesOpen = true)}
    onUpdates={updates ? () => updates.show() : undefined}
    newer={updates?.offer?.version}
    onExample={(ex) => void openExample(ex)}
    onAbout={() => (aboutOpen = true)}
    onPublish={() => (publishing = true)}
  />

  <Messages
    {notice}
    locked={store !== null && readOnly && !codeOnly}
    above={layout.bottomOpen && !codeOnly ? panel.bottom : 0}
    errorLine={firstError ? lineOf(firstError.span.from) : null}
    onGoToError={() => firstError && reveal(firstError)}
    onDismiss={() => (notice = null)}
  >
    {#if updates?.news}
      <div class="message info" role="status" transition:rise>
        <Icon name="update" />
        <span class="message-text">{tr("Gembarq Studio {1} is here.", updates.news.version)}</span>
        <button class="btn small primary" onclick={() => updates.show()}>{tr("What is new")}</button>
        <button class="icon-btn small" aria-label={tr("Dismiss")} title={tr("Dismiss")} onclick={() => updates.close()}><Icon name="close" size={14} /></button>
      </div>
    {:else if updates && !updates.open && (updates.step === "ready" || updates.failure)}
      <div class="message {updates.failure ? 'danger' : 'info'}" role="status" transition:rise>
        <Icon name={updates.failure ? "error" : "update"} />
        <span class="message-text">{updates.failure ? tr("The update did not arrive.") : tr("Gembarq Studio {1} is ready to install.", updates.offer?.version ?? "")}</span>
        <button class="btn small" onclick={() => (updates.open = true)}>{updates.failure ? tr("Look at it") : tr("Continue…")}</button>
      </div>
    {/if}
    {#if conflict}
      <div class="message warn" role="alert" transition:rise>
        <Icon name="warning" />
        <span class="message-text">{tr("{1} changed on disk.", file?.name ?? "")}</span>
        <button class="btn small" onclick={() => conflict && reloadFrom(conflict)}>{tr("Reload (discard my changes)")}</button>
        <button class="btn small" onclick={keepMine}>{tr("Keep mine")}</button>
      </div>
    {/if}
    {#if recovery && store}
      <div class="message info recovery" role="alert" transition:rise>
        <Icon name="info" />
        <span class="message-text">
          <Words text={"Unsaved changes to **{1}** from {2} were kept when Studio closed."} values={[recovery.name, whenLabel(recovery.at)]} />
          {#if file && recovery.baseText !== file.text}{tr("The file has changed on disk since then.")}{/if}
        </span>
        <button class="btn small primary" onclick={restoreDraft}>{tr("Restore")}</button>
        <button class="btn small" onclick={discardDraft}>{tr("Discard")}</button>
      </div>
    {/if}
  </Messages>

  {#if store && view && snapshot}
    <main
      class="panes"
      class:previewing
      class:sizing
      style:--left="{panel.left}px"
      style:--right="{panel.right}px"
      style:--left-w="{layout.leftOpen ? panel.left : 0}px"
      style:--right-w="{inspectorShown ? panel.right : 0}px"
    >
      <nav class="activity-bar" aria-label={tr("Panels")}>
        <button
          class="activity"
          class:on={layout.leftOpen}
          aria-pressed={layout.leftOpen}
          aria-label={tr("Outline")}
          title={tr("Outline (Ctrl+B)")}
          onclick={() => setLayout({ ...layout, leftOpen: !layout.leftOpen })}><Icon name="outline" size={18} /></button>
        <button
          class="activity"
          class:on={layout.bottomOpen && bottomTab === "problems"}
          aria-pressed={layout.bottomOpen && bottomTab === "problems"}
          aria-label={tr("Show problems")}
          title={tr("Problems")}
          onclick={() => openTab("problems", true)}><Icon name="problems" size={18} />{#if errorCount > 0}<span class="activity-badge">{errorCount}</span>{/if}</button>
        <span class="spacer"></span>
        <button
          class="activity"
          class:on={inspectorShown}
          aria-pressed={inspectorShown}
          aria-label={tr("Inspector")}
          title={tr("Inspector (Ctrl+Alt+B). It also opens when you pick something.")}
          disabled={previewing}
          onclick={() => showInspector(!inspectorShown)}><Icon name="inspector" size={18} /></button>
      </nav>
      <div class="side left" hidden={!layout.leftOpen}>
        <div class="panel-header">
          {#if pane === "layout" && !codeOnly}
            <div class="left-tabs" role="tablist" aria-label={tr("Left column")}>
              <button role="tab" aria-selected={!widgetsShown} class:active={!widgetsShown} onclick={() => setLayout({ ...layout, leftTab: "outline" })}>{tr("Outline")}</button>
              <button role="tab" aria-selected={widgetsShown} class:active={widgetsShown} onclick={() => setLayout({ ...layout, leftTab: "widgets" })}>{tr("Widgets")}</button>
            </div>
          {:else}
            <h2 class="panel-title">{tr("Outline")}</h2>
          {/if}
          <span class="spacer"></span>
          <button class="icon-btn small" aria-label={tr("Hide outline")} title={tr("Hide the left column (Ctrl+B)")} onclick={() => setLayout({ ...layout, leftOpen: false })}><Icon name="panel-left" size={14} /></button>
        </div>
        {#if widgetsShown}
          <WidgetPalette handlers={paletteHandlers} />
        {:else}
          <ProjectTree onCollapseAll={() => (collapsed = new Set(outline.filter((o) => o.children.length).map((o) => o.key)))} items={outline} selected={selectedPath} {collapsed} onSelect={onSelectItem} {onToggle} counts={placed.byStation} onAdd={startAdd} more={readOnly || !view ? [] : addableToApp(view)} onMenu={onOutlineMenu} />
        {/if}
        <!-- A focusable separator is the ARIA window-splitter pattern (drag or arrow keys). -->
        <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
        <div
          class="resize-x right-edge"
          role="separator"
          aria-orientation="vertical"
          aria-label={tr("Resize outline")}
          aria-valuenow={panel.left}
          aria-valuemin={LIMITS.left.min}
          aria-valuemax={LIMITS.left.max}
          tabindex="0"
          onpointerdown={(e) => startResize(e, "left")}
          onkeydown={(e) => resizeKey(e, "left")}
        ></div>
      </div>
      <div
        class="center"
        class:code-only={codeOnly}
        class:bottom-open={layout.bottomOpen}
        style:--bottom-h="{panel.bottom}px"
      >
        <div class="visual-pane" role="tabpanel" hidden={codeOnly}>
          {#if pane === "layout"}
            {#if shownStation}
              <LayoutCanvas
                {store}
                {view}
                viewVersion={snapshot.viewVersion}
                station={shownStation}
                selected={selectedPath}
                {readOnly}
                sourceFile={file?.name ?? "app.gembarq"}
                asset={async (path) => (await docHost.readAsset?.(file?.path ?? "", path)) ?? null}
                {run}
                onSelect={(p, quiet) => (quiet ? select(p) : pick(p))}
                onStation={(n) => {
                  canvasStation = n;
                  sheetScope = `station:${n}`;
                }}
                onAddScreen={() => (templatesOpen = true)}
                onFill={(t) => void fillBlank(t)}
                onEvent={(w) => void openPieceEvent(w)}
                onTranslate={(find) => (translating = { find })}
                onCopy={(w) => void duplicatePiece(w, shownStation)}
                onMenu={(m) => (menuOpen = m)}
                onReveal={revealFromDiagram}
                paletteOpen={layout.leftOpen && widgetsShown}
                onTogglePalette={togglePalette}
                bind:inserter={paletteHandlers}
              />
            {:else}
              <div class="empty-state small">
                <span class="empty-icon" aria-hidden="true"><Icon name="station" size={28} /></span>
                <p class="empty-title">{tr("No stations yet")}</p>
                <p class="muted canvas-empty">{tr("Start from a working screen, or write one in the code view.")}</p>
                <button class="btn primary" disabled={readOnly} onclick={() => (templatesOpen = true)}><Icon name="plus" size={14} /> {tr("Add a screen…")}</button>
              </div>
            {/if}
          {:else if pane === "events"}
            <EventSheet bind:ask={askActions} onMenu={(m) => (menuOpen = m)} onReveal={revealFromDiagram} onNameWidget={nameWidgetForEvent} {view} text={viewText} scope={shownScope} selected={selectedPath} {readOnly} {run} settled={() => store?.settled() ?? Promise.resolve()} onSelect={select} onUndo={() => void store?.undo()} onRunEvent={readOnly ? undefined : (sc, i, values) => void runFromSheet(sc, i, values)} onConnect={(change) => connectFromSheet(view?.stations.find((x) => `station:${x.name}` === shownScope) ?? null, change)} {ran} onScope={(sc) => {
              sheetScope = sc;
              if (sc.startsWith("station:")) canvasStation = sc.slice("station:".length);
            }} />
          {:else if pane === "diagrams"}
            <DiagramsPane
              client={store.client}
              uri={store.uri}
              version={snapshot.version}
              diagnostics={snapshot.diagnostics}
              fileStem={splitFileName(file?.name ?? "app").stem}
              station={shownStation}
              exportFile={host.exportFile?.bind(host)}
              onSelectSource={selectFromDiagram}
              onRevealSource={revealFromDiagram}
              {inSheet}
              onOpenSheet={openSheetFromDiagram}
              onNotice={(kind, text) => (notice = { kind, text })}
              {diagramStyle}
              onStyle={(st) => {
                diagramStyle = st;
                saveDiagramStyle(st);
              }}
            />
          {/if}
          {#if previewOpened}
            {#key store}
              <PreviewPane
                bind:this={previewPane}
                hidden={pane !== "preview"}
                {store}
                host={docHost}
                filePath={file?.path ?? "app.gembarq"}
                sourceFile={file?.name ?? "app.gembarq"}
                viewVersion={snapshot.viewVersion}
                {readOnly}
                {previewUrl}
                bind:rows={traceRows}
                bind:logs={logRows}
                bind:calls={callRows}
                bind:ran
                bind:simOpen={layout.simOpen}
                bind:liveApply={layout.liveApply}
                playIn={layout.playIn}
                playSize={playChoices.size}
                playOnTop={layout.playOnTop}
                bind:network={layout.network}
                bind:unsavedServers
                restored={restoredServers}
                bind:running={playState}
                onPlaySize={(size) => setPlayChoices({ ...playChoices, size })}
                onLayout={() => showPane("layout")}
              />
            {/key}
          {/if}
        </div>
        {#if previewing && !layout.bottomOpen}
          <!-- The last line the Timeline shows by default (info and up). -->
          {@const last = logRows.filter((r) => r.level !== "debug").at(-1)}
          <div class="preview-strip">
            <div class="bottom-tabs strip-tabs" role="tablist" aria-label={tr("Preview output")}>
              <button role="tab" aria-selected="false" title={tr("Open the panel on Problems")} onclick={() => openTab("problems")}>
                <Icon name="problems" size={14} />{tr("Problems")} <span class="tab-count" class:err={errorCount > 0} class:warn={errorCount === 0 && warningCount > 0}>{errorCount + warningCount}</span>
              </button>
              <button role="tab" aria-selected="false" title={tr("Open the panel on the timeline")} onclick={() => openTab("timeline")}>
                <Icon name="log" size={14} />{tr("Timeline")}{#if logProblems > 0}<span class="tab-count" class:err={logErrors > 0} class:warn={logErrors === 0}>{logProblems}</span>{/if}
              </button>
            </div>
            <button class="strip-last lvl-{last?.level ?? 'none'}" title={tr("Open the timeline")} onclick={() => openTab("timeline")}>
              {#if last}<b>{last.level}</b> {logText(view, last)}{:else}<span class="muted">{tr("The app's log lines show here.")}</span>{/if}
            </button>
            <button class="icon-btn small" aria-label={tr("Open panel")} title={tr("Open the panel (Ctrl+J)")} onclick={() => openTab(bottomTab)}><Icon name="chevron-up" size={14} /></button>
          </div>
        {/if}
        <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
        <div
          class="resize-y"
          role="separator"
          aria-orientation="horizontal"
          aria-label={tr("Resize bottom panel")}
          aria-valuenow={panel.bottom}
          aria-valuemin={LIMITS.bottom.min}
          aria-valuemax={LIMITS.bottom.max}
          tabindex="0"
          hidden={!layout.bottomOpen || codeOnly}
          onpointerdown={(e) => startResize(e, "bottom")}
          onkeydown={(e) => resizeKey(e, "bottom")}
        ></div>
        <section class="bottom-panel" aria-label={tr("Bottom panel")} hidden={!layout.bottomOpen}>
          <div class="bottom-tabs" role="tablist" aria-label={tr("Bottom panel tabs")}>
            {#if !previewing}
              <button role="tab" aria-selected={bottomTab === "code"} class:active={bottomTab === "code"} onclick={() => openTab("code")}><Icon name="code" size={14} />{tr("Code")}</button>
            {/if}
            <button role="tab" aria-selected={bottomTab === "problems"} class:active={bottomTab === "problems"} onclick={() => openTab("problems")}>
              <Icon name="problems" size={14} />{tr("Problems")} <span class="tab-count" class:err={errorCount > 0} class:warn={errorCount === 0 && warningCount > 0}>{errorCount + warningCount}</span>
            </button>
            {#if previewOpened}
              <button role="tab" aria-selected={bottomTab === "timeline"} class:active={bottomTab === "timeline"} onclick={() => openTab("timeline")}>
                <Icon name="log" size={14} />{tr("Timeline")}{#if logProblems > 0}<span class="tab-count" class:err={logErrors > 0} class:warn={logErrors === 0}>{logProblems}</span>{/if}
              </button>
            {/if}
            <span class="spacer"></span>
            <button class="icon-btn small" aria-label={tr("Close panel")} title={tr("Close panel (Ctrl+J)")} onclick={() => setLayout(toggleBottom(layout))}><Icon name="close" size={14} /></button>
          </div>
          <section class="text-pane" hidden={bottomTab !== "code"} bind:this={editorHost} aria-label={tr("Text view")}></section>
          {#if bottomTab === "problems"}
            <Problems diagnostics={snapshot.diagnostics} {lineOf} onReveal={reveal} {onFix} {readOnly} {strict} onStrict={setStrict} onExplain={(d) => (explainCode = d.code)} />
          {/if}
          {#if previewOpened}
            <div class="trace-slot" hidden={bottomTab !== "timeline"}>
              <Timeline
                logs={logRows}
                trace={traceRows}
                calls={callRows}
                bind:engine={layout.engineDetails}
                onClear={() => {
                  logRows = [];
                  traceRows = [];
                  callRows = [];
                }}
                traceTarget={(r) => (r.source === "runtime" && view ? traceTarget(view, r.kind, r.detail) : null)}
                logTarget={(r) => (view ? logTarget(view, r.fields) : null)}
                logText={(r) => logText(view, r)}
                onLogFiles={() => (logFilesOpen = true)}
                onJump={jumpFromTrace}
                onCase={(c) => void showCase(c)}
                onRecord={(c) => void startRecording(c.recorded)}
              />
            </div>
          {/if}
        </section>
      </div>
      <div class="side right" hidden={!inspectorShown}>
        <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
        <div
          class="resize-x left-edge"
          role="separator"
          aria-orientation="vertical"
          aria-label={tr("Resize inspector")}
          aria-valuenow={panel.right}
          aria-valuemin={LIMITS.right.min}
          aria-valuemax={LIMITS.right.max}
          tabindex="0"
          onpointerdown={(e) => startResize(e, "right")}
          onkeydown={(e) => resizeKey(e, "right")}
        ></div>
        <div class="panel-header">
          <h2 class="panel-title">{tr("Inspector")}</h2>
          <button class="icon-btn small" aria-label={tr("Hide inspector")} title={tr("Hide the Inspector (Ctrl+Alt+B). It opens again when you pick something.")} onclick={() => showInspector(false)}><Icon name="panel-right" size={14} /></button>
        </div>
        {#if !previewing}<Inspector
            text={viewText}
            {view}
            {selection}
            {readOnly}
            {run}
            setProps={(node, changes, title) => (store ? setProps(store, run, node, changes, title) : Promise.resolve(tr("No file is open.")))}
            onAskHelper={helperReady ? (ev, scope) => openHelper(ev.span, scope === "app" ? null : scope, `on ${ev.triggerSrc}`) : undefined}
            {adding}
            onAdd={startAdd}
            onCancelAdd={() => (adding = null)}
            onConnect={(target) => (connecting = { target })}
            onTool={openTool}
            onLanguages={() => (translating = { find: "" })}
            {canTest}
            onSelect={pick}
          />{/if}
      </div>
    </main>
    <footer class="status-bar" aria-label={tr("Status")}>
      <span class="status-item" class:dirty={unsaved || untitled}>
        <span class="status-dot" aria-hidden="true"></span>{untitled ? tr("Not saved yet") : unsaved ? tr("Unsaved changes") : tr("Saved")}
      </span>
      <button
        class="status-item status-problems"
        class:err={errorCount > 0}
        class:warn={errorCount === 0 && warningCount > 0}
        aria-label={tr("Problems: {1}, {2}", errorCount === 1 ? tr("1 error") : tr("{1} errors", errorCount), warningCount === 1 ? tr("1 warning") : tr("{1} warnings", warningCount))}
        title={tr("Show problems")}
        onclick={() => openTab("problems", true)}><Icon name="error" size={13} /> {errorCount}<Icon name="warning" size={13} /> {warningCount}</button>
      {#if pane !== "preview" && shownStation}<span class="status-item"><Icon name="station" size={13} />{shownStation}</span>{/if}
      <span class="spacer"></span>
      {#if host.kind !== "tauri"}
        <span class="status-item mode" title={host.kind === "browser" ? tr("Running in a browser; files go through the browser's file access.") : tr("A demo session: files stay in this tab and are lost when it closes.")}
          >{host.kind === "browser" ? tr("Browser") : tr("Demo: files stay in this tab")}</span
        >
      {/if}
      <button
        class="status-item status-btn"
        aria-label={tr("Compact layout")}
        aria-pressed={density === "compact"}
        title={density === "compact" ? tr("Compact layout is on (smaller controls). Click for the roomy layout.") : tr("Compact layout: smaller controls for small monitors")}
        onclick={toggleDensity}><Icon name="collapse" size={13} />{tr("Compact")}</button>
      <button class="status-item status-btn" title={tr("Keyboard shortcuts (Ctrl+/)")} onclick={() => (shortcutsOpen = true)}><Icon name="keyboard" size={13} />{tr("Shortcuts")}</button>
    </footer>
    {#if unsavedAsk}
      <UnsavedDialog fileName={file?.name ?? tr("Untitled")} action={unsavedAsk.action} onChoose={answerUnsaved} />
    {/if}
    {#if publishing && store}
      <PublishDialog
        {host}
        sourceName={file?.name ?? "app.gembarq"}
        sourcePath={file?.path ?? ""}
        assets={shelf.files}
        source={async () => {
          await store?.settled();
          return store?.text ?? "";
        }}
        hasErrors={snapshot.diagnostics.some((d) => d.severity === "error")}
        onClose={() => (publishing = false)}
        {view}
        {errorCount}
        mocks={async () => (await docHost.readCompanion?.(file?.path ?? "", mocksFileName(file?.name ?? "app.gembarq"))) ?? null}
        tests={runTests}
        onBump={bumpVersion}
        onSetupSigning={() => openSigning(true)}
        onPublished={() => (published = true)}
      />
    {/if}
  {:else}
    <WelcomeScreen
      {examples}
      drafts={leftDrafts}
      {recent}
      canOpenPath={Boolean(host.openPath)}
      guides={GUIDES}
      onFirstApp={() => void firstApp()}
      onStarter={(t) => void newFromTemplate(t)}
      onNewProject={() => (newProjectOpen = true)}
      onNewApp={() => void newBlank()}
      onOpen={() => void doOpen()}
      onExample={(ex) => void openExample(ex)}
      onDraft={(d) => void openDraft(d)}
      onRecent={(r) => void openRecent(r)}
      onForgetRecent={forgetRecent}
      onGuide={startGuide}
    />
  {/if}
  {#if patternOpen}
    <PatternDialog onClose={() => (patternOpen = false)} />
  {/if}
  {#if logFilesOpen}
    <LogFilesDialog onClose={() => (logFilesOpen = false)} />
  {/if}
  {#if translating && view}
    <LanguagesDialog
      {view}
      {readOnly}
      find={translating.find}
      language={translatedInto}
      onLanguage={(c) => (translatedInto = c)}
      run={async (cmd) => {
        const err = await run(cmd);
        await store?.settled();
        return err;
      }}
      onClose={() => (translating = null)}
    />
  {/if}
  {#if shortcutsOpen}
    <ShortcutsDialog onClose={() => (shortcutsOpen = false)} />
  {/if}
  {#if guide}
    {#key guide.id}<GuidePanel {guide} ctx={guideCtx} onAction={runGuideAction} onGuide={startGuide} onClose={() => (guideId = null)} />{/key}
  {/if}
  {#if signingOpen}
    <SigningDialog
      {host}
      sourceName={file?.name ?? "app.gembarq"}
      onClose={closeSigning}
      onPublish={store ? () => { reopenPublish = true; closeSigning(); } : undefined}
      onKeys={(n) => (keyCount = n)}
      onTrustSaved={() => (trustSaved = true)}
    />
  {/if}
  {#if helper && view}
    <HelperDialog
      text={helper.text}
      {view}
      span={helper.span}
      station={helper.station}
      label={helper.label}
      initialRequest={helper.request}
      settings={helperSettings}
      onSettings={(s) => {
        helperSettings = s;
        saveHelper(s);
      }}
      chat={(s, messages) => host.chat!({ url: s.url, model: s.model, messages })}
      check={checkCandidate}
      onApply={applyHelper}
      onClose={() => (helper = null)}
    />
  {/if}
  {#if connecting && view}
    <!-- A window that is still fading out must not be reused for the next request. -->
    {#key connecting}
      <ConnectDialog
        {view}
        target={connecting.target}
        run={async (cmd) => {
          const err = await run(cmd);
          await store?.settled();
          return err;
        }}
        onSample={useSample}
        onTry={canTest && !untitled ? (api, endpoint, use) => (testing = { api, endpoint, use }) : undefined}
        onImport={connecting.resolve
          ? undefined
          : (api) => {
              connecting = null;
              importing = api;
            }}
        sheet={connecting.sheet}
        onDone={connected}
      />
    {/key}
  {/if}
  {#if importing && view}
    {@const api = view.apis.find((a) => a.name === importing)}
    {#if api}
      <ImportDialog
        {view}
        {api}
        run={async (cmd) => {
          const err = await run(cmd);
          await store?.settled();
          await tick();
          return err;
        }}
        onDone={(n) => {
          const to = `api:${importing}`;
          importing = null;
          if (n) pick(to);
        }}
      />
    {/if}
  {/if}
  {#if testing && view}
    {@const t = testing}
    {@const api = view.apis.find((a) => a.name === t.api)}
    {#if api}
      <TestRequestDialog
        host={docHost}
        filePath={file?.path ?? ""}
        {api}
        endpoint={t.endpoint}
        appAddress={addressWords(view, api).replace(/, unless.*$/, "")}
        ir={currentIr}
        onRecord={t.use ? undefined : (c) => void startRecording(c.recorded)}
        onUseAnswer={t.use || (t.endpoint && requestForm(t.endpoint) && !readOnly) ? useAsExample : undefined}
        onClose={() => (testing = null)}
      />
    {/if}
  {/if}
  {#if recording && file}
    <RecordDialog call={recording.call} pathPattern={recording.path} scenarios={recording.scenarios} scenario={recording.scenario} fileName={mocksFileName(file.name)} save={saveRecorded} onClose={() => (recording = null)} />
  {/if}
  {#if explainCode}
    <ExplainDialog code={explainCode} load={(c) => engine.explain(c)} onClose={() => (explainCode = null)} />
  {/if}
  {#if aboutOpen}
    <AboutDialog
      {host}
      {version}
      {helperOn}
      onHelperOn={(on) => {
        helperOn = on;
        saveHelperOn(on);
      }}
      onUpdates={updates
        ? () => {
            aboutOpen = false;
            updates.show();
          }
        : undefined}
      onClose={() => (aboutOpen = false)}
    />
  {/if}
  {#if updates?.open}
    <UpdateDialog {updates} version={version ?? ""} onInstall={() => void installUpdate()} />
  {/if}
  {#if templatesOpen}
    <ScreenTemplatesDialog onPick={(t) => void addScreen(t)} onClose={() => (templatesOpen = false)} />
  {/if}
  {#if newProjectOpen}
    <NewProjectDialog
      canCreateFolder={typeof host.createProject === "function"}
      onCreate={createProject}
      onBlank={(n) => void newBlank(n)}
      onClose={() => (newProjectOpen = false)}
    />
  {/if}
  {#if menuOpen}
    <ContextMenu menu={menuOpen} onClose={() => (menuOpen = null)} />
  {/if}
  {#if frame && hasFrame}
    <div class="frame-buttons"><WindowButtons {frame} state={win} /></div>
  {/if}
</div>
