<script lang="ts">
  import { onDestroy, tick } from "svelte";
  import type { DiagnosticView, DiagramStyle, EditCommand, Snapshot, Span } from "@gembarq/ir-types/edit";
  import { DocumentStore } from "../document/store.js";
  import type { EngineClient } from "../engine/client.js";
  import { createTextView, type TextView } from "../editor/text-view.js";
  import { textHash, type ExternalChange, type SaveResult, type StudioFile, type StudioHost } from "../host.js";
  import { mocksFileName } from "@gembarq/mock-sim";
  import { newAppSource, projectSlug, scaffoldProject } from "../model/project.js";
  import NewProjectDialog from "./NewProjectDialog.svelte";
  import ScreenTemplatesDialog from "./ScreenTemplatesDialog.svelte";
  import ShortcutsDialog from "./ShortcutsDialog.svelte";
  import AboutDialog from "./AboutDialog.svelte";
  import GuidePanel from "./GuidePanel.svelte";
  import ExplainDialog from "./ExplainDialog.svelte";
  import HelperDialog from "./HelperDialog.svelte";
  import { eventAt, type HelperSettings } from "../model/helper.js";
  import HelpMenu from "./HelpMenu.svelte";
  import SigningDialog from "./SigningDialog.svelte";
  import { GUIDES, guideById, type GuideAction, type GuideContext } from "../model/guides.js";
  import { appendTemplate, instantiate, type ScreenTemplate } from "../model/templates.js";
  import { clearDraft, draftToOffer, listDrafts, saveDraft, whenLabel, type Draft } from "./drafts.js";
  import { loadDensity, loadDiagramStyle, loadHelper, loadStrict, saveDensity, saveDiagramStyle, saveHelper, saveStrict, type Density } from "./prefs.js";
  import { loadRecent, saveRecent, shortFolder, withRecent, withoutRecent, type RecentFile } from "./prefs.js";
  import { ancestorKeys, buildOutline, indexView, selectionAt, type AddTarget, type OutlineItem } from "../model/outline.js";
  import DiagramsPane from "./DiagramsPane.svelte";
  import EventSheet from "./EventSheet.svelte";
  import Inspector from "./Inspector.svelte";
  import LayoutCanvas from "./LayoutCanvas.svelte";
  import PreviewPane from "./PreviewPane.svelte";
  import Problems from "./Problems.svelte";
  import PublishDialog from "./PublishDialog.svelte";
  import UnsavedDialog, { type UnsavedChoice } from "./UnsavedDialog.svelte";
  import ProjectTree from "./ProjectTree.svelte";
  import WidgetPalette, { type PaletteHandlers } from "./WidgetPalette.svelte";
  import FileMenu from "./FileMenu.svelte";
  import type { StudioApi, StudioExample } from "./api.js";
  import Timeline from "./Timeline.svelte";
  import Icon from "./Icon.svelte";
  import { historyKeyOf, isTextEntry } from "./keys.js";
  import { loadTheme, nextTheme, resolveTheme, saveTheme, systemTheme, type Theme, type ThemePref } from "./theme.js";
  import type { LogRow, TraceRow } from "../preview/session.js";
  import { logTarget, traceTarget } from "../model/trace-link.js";
  import { NO_PROBLEMS, placeProblems } from "../model/problems.js";
  import { withVersion } from "../model/publish-check.js";
  import { setProblemsCtx } from "./problems-ctx.js";
  import {
    LIMITS,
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
  }

  let { host, engine, onReady, onTitle, previewUrl = "preview.html", examples = [], version }: Props = $props();

  let store = $state.raw<DocumentStore | null>(null);
  let file = $state.raw<StudioFile | null>(null);
  let snapshot = $state.raw<Snapshot | null>(null);
  let dirty = $state(false);
  let canUndo = $state(false);
  let canRedo = $state(false);
  let selectedPath = $state<string | null>(null);
  let collapsed = $state(new Set<string>());
  let notice = $state<{ kind: "info" | "error"; text: string } | null>(null);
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
  /** Opened from New app or an example: no file on disk yet, so Save asks where. */
  const untitled = $derived(file !== null && file.path === "");
  const docHost = $derived<StudioHost>(untitled ? scratchHost(host) : host);

  function scratchHost(h: StudioHost): StudioHost {
    const over: Partial<StudioHost> = {
      readCompanion: async (_src, name) => scratch.get(name) ?? null,
      writeCompanion: async (_src, name, text): Promise<SaveResult> => {
        scratch.set(name, text);
        return { ok: true, hash: textHash(text) };
      },
    };
    return Object.assign(Object.create(h) as StudioHost, over);
  }

  // --- Crash recovery (A-33) ---------------------------------------------------------------
  /** A kept draft of the open file that differs from the disk, offered for restore. */
  let recovery = $state.raw<Draft | null>(null);
  /** Drafts left from earlier sessions, listed on the welcome screen. */
  const leftDrafts = listDrafts();

  function keepDraft(): void {
    const s = store;
    const f = file;
    if (!s || !f || !s.dirty || recovery) return;
    saveDraft({ path: f.path, name: f.name, text: s.text, baseText: s.savedText, at: Date.now() });
  }

  // While there are unsaved changes, keep the text (debounced); once saved or clean, drop it.
  $effect(() => {
    const f = file;
    const d = dirty;
    void snapshot;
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
    await store.replaceText(d.text, "Restore unsaved changes");
    notice = { kind: "info", text: `Restored unsaved changes to ${d.name}. Undo takes them back out.` };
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
  /** Colour theme (light / dark / follow the OS), applied to `<html data-theme>`. */
  let themePref = $state<ThemePref>(loadTheme());
  let osTheme = $state<Theme>(systemTheme());
  const theme = $derived(resolveTheme(themePref, osTheme));
  $effect(() => {
    if (typeof document !== "undefined") document.documentElement.dataset["theme"] = theme;
  });
  $effect(() => {
    const mq = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: light)") : null;
    if (!mq) return;
    const on = (): void => void (osTheme = mq.matches ? "light" : "dark");
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  });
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

  function cycleTheme(): void {
    themePref = nextTheme(themePref);
    saveTheme(themePref);
  }
  const themeLabel = $derived(themePref === "system" ? `Theme: follow the system (${theme})` : `Theme: ${themePref}`);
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
      if (bottomBeforePreview !== null) layout.bottomOpen = bottomBeforePreview;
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

  function startAdd(t: AddTarget): void {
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
  function startResize(e: PointerEvent, which: "left" | "right" | "bottom"): void {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    const y0 = e.clientY;
    const start = which === "left" ? layout.leftWidth : which === "right" ? layout.rightWidth : layout.bottomHeight;
    const move = (ev: PointerEvent): void => {
      if (which === "left") layout.leftWidth = clamp(start + ev.clientX - x0, LIMITS.left);
      else if (which === "right") layout.rightWidth = clamp(start - (ev.clientX - x0), LIMITS.right);
      else layout.bottomHeight = clamp(start - (ev.clientY - y0), LIMITS.bottom);
      textView?.view.requestMeasure();
    };
    const up = (): void => {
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
    if (which === "left") layout.leftWidth = clamp(layout.leftWidth + d, LIMITS.left);
    else if (which === "right") layout.rightWidth = clamp(layout.rightWidth - d, LIMITS.right);
    else layout.bottomHeight = clamp(layout.bottomHeight + d, LIMITS.bottom);
    textView?.view.requestMeasure();
  }
  let canvasStation = $state<string | null>(null);
  let sheetScope = $state<string>("app");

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
      if (at) openHelper(at.event.span, at.station, `on ${at.event.triggerSrc}`, `Fix this problem: ${d.message}`);
    },
  });
  const title = $derived(`${dirty ? "● " : ""}${file?.name ?? "Untitled"} — Gembarq Studio`);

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

  async function open(f: StudioFile, companions: Readonly<Record<string, string>> = {}): Promise<void> {
    teardown();
    scratch = new Map(Object.entries(companions));
    const uri = f.path === "" ? `file:///untitled/${encodeURI(f.name)}` : `file:///${encodeURI(f.path.replace(/\\/g, "/").replace(/^\//, ""))}`;
    const s = await DocumentStore.open(engine, uri, f.text, { strict });
    store = s;
    file = f;
    snapshot = s.snapshot;
    selectedPath = null;
    conflict = null;
    computeLines(s.text);
    refreshStatus(s);
    unsubscribe = s.subscribe((e) => {
      if (e.type === "snapshot") {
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

  function teardown(): void {
    unwatch?.();
    unwatch = null;
    unsubscribe?.();
    unsubscribe = null;
    if (store) void store.close();
  }

  onDestroy(teardown);

  // Mount the text view whenever a document is open.
  $effect(() => {
    const s = store;
    const el = editorHost;
    if (!s || !el) return;
    const tv = createTextView({
      parent: el,
      store: s,
      onCursor: (at) => void followCursor(s, at),
      onError: (m) => (notice = { kind: "error", text: m }),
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
  let previewPane = $state<{ runEvent: (scope: string | null, index: number, values: readonly string[]) => Promise<string | null> } | undefined>(undefined);

  /** ▶ on an Event Sheet row: show the preview and run that event there (A-41). */
  async function runFromSheet(scope: string | null, index: number, values: string[]): Promise<void> {
    previewOpened = true;
    showPane("preview");
    await tick();
    const pp = previewPane;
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

  /** `mes_station_rest.gembarq` → stem and extension, so the stem keeps the room (A-32). */
  function splitFileName(name: string): { stem: string; ext: string } {
    const i = name.lastIndexOf(".");
    return i > 0 ? { stem: name.slice(0, i), ext: name.slice(i) } : { stem: name, ext: "" };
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
    if (!store) return "No document is open";
    // Panes may hold node refs in reactive state; the worker needs plain objects.
    const res = await store.command($state.snapshot(cmd) as EditCommand);
    if (res.ok) {
      notice = null;
      return null;
    }
    return res.reason === "stale_version" ? "The text changed meanwhile; try again." : res.message;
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
    if (!(await confirmLeave("open another file"))) return;
    const f = await host.openDialog();
    if (f) await open(f);
  }

  /** A blank one-station app, not saved yet (A-33). */
  async function newBlank(name = "New App"): Promise<void> {
    if (!(await confirmLeave("start a new app"))) return;
    newProjectOpen = false;
    await open({ path: "", name: `${projectSlug(name) || "new-app"}.gembarq`, text: newAppSource(name) });
  }

  /** New project folder (A-33). Resolves to an error message for the dialog, or `null`. */
  async function createProject(name: string): Promise<string | null> {
    if (!host.createProject) return "This host cannot create folders.";
    if (!(await confirmLeave("create a project"))) return null;
    const sc = scaffoldProject(name);
    try {
      const f = await host.createProject({ folder: sc.folder, files: sc.files, main: sc.main });
      if (!f) return null;
      newProjectOpen = false;
      await open(f);
      notice = { kind: "info", text: `Created the project folder ${sc.folder}. Run git init there to version it.` };
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }

  async function openExample(ex: StudioExample): Promise<void> {
    if (!(await confirmLeave("open an example"))) return;
    const { source, mocks } = await ex.load();
    const name = `${ex.id}.gembarq`;
    await open({ path: "", name, text: source }, mocks ? { [mocksFileName(name)]: mocks } : {});
    notice = { kind: "info", text: `${ex.title} is open as a copy. Save keeps it as your own file.` };
  }

  async function openRecent(r: RecentFile): Promise<void> {
    if (!host.openPath) return;
    if (!(await confirmLeave("open another file"))) return;
    try {
      await open(await host.openPath(r.path));
    } catch {
      forgetRecent(r.path);
      notice = { kind: "error", text: `${r.name} is no longer at ${r.path}. It was removed from Recent.` };
    }
  }

  function forgetRecent(path: string): void {
    recent = withoutRecent(recent, path);
    saveRecent(recent);
  }

  // In a browser tab, closing or reloading with unsaved changes gets the browser's own warning.
  $effect(() => {
    if (!dirty || host.kind === "tauri" || typeof window === "undefined") return;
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
    if (!store || !dirty) return true;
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
      notice = { kind: "info", text: `Saved ${file.name}` };
      return true;
    }
    if (res.conflict) {
      conflict = { text: res.diskText, hash: res.diskHash };
      notice = { kind: "error", text: `${file.name} changed on disk. Reload it or keep your version.` };
    } else {
      notice = { kind: "error", text: `Could not save: ${res.message}` };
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
    if ((file.path === "" || dirty) && !(await save())) return;
    const s = store;
    const f = file;
    try {
      await s.settled();
      const mocks = (await host.readCompanion?.(f.path, mocksFileName(f.name))) ?? undefined;
      if (snapshot?.diagnostics.some((d) => d.code === "syntax")) {
        notice = { kind: "error", text: "Fix the syntax errors first, then export the docs again." };
        return;
      }
      const pages = await s.client.docs(s.uri, f.name, mocks, diagramStyle);
      if (!pages) return;
      const dir = await host.writeDocs(f.path, pages);
      notice = { kind: "info", text: `Wrote ${pages.length} docs pages to ${dir}. Commit them with the source.` };
    } catch (e) {
      notice = { kind: "error", text: `Could not write the docs: ${e instanceof Error ? e.message : String(e)}` };
    }
  }

  async function saveAs(): Promise<boolean> {
    if (!store || !file) return false;
    await store.settled();
    const text = store.text;
    const wasUntitled = file.path === "";
    const before = file;
    const f = await host.saveAs(text, file.name);
    if (!f) return false;
    if (before.path !== f.path) clearDraft(before);
    store.markSaved(text);
    unwatch?.();
    file = f;
    unwatch = host.watch(f.path, onExternalChange);
    remember(f);
    // An example's mocks (or scenarios saved in Preview) go next to the new file.
    if (wasUntitled && host.writeCompanion) {
      for (const [name, body] of scratch) {
        const target = name.endsWith(".mocks.json") ? mocksFileName(f.name) : name;
        await host.writeCompanion(f.path, target, body);
      }
    }
    scratch = new Map();
    notice = { kind: "info", text: `Saved ${f.name}` };
    return true;
  }

  /** External edits (VS Code, `git pull`) go through the store as one undoable step (§8.4). */
  async function onExternalChange(change: ExternalChange): Promise<void> {
    const s = store;
    if (!s || !file) return;
    if (change.text === s.savedText) return;
    if (s.dirty) {
      conflict = change;
      notice = { kind: "error", text: `${file.name} changed on disk while you have unsaved changes.` };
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
    notice = { kind: "info", text: `Reloaded ${file.name} from disk` };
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
  /** The helper needs a host that can reach a model server and a file that parses. */
  const helperReady = $derived(typeof host.chat === "function" && store !== null && !readOnly);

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
    if (!store || !helper) return "The file is closed.";
    if (store.text !== helper.text) return "The file changed while the helper worked. Ask again.";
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
  });

  function startGuide(id: string): void {
    guideId = id;
    visited = new Set(store ? [pane] : []);
  }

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
      notice = { kind: "info", text: "Open or create an app first." };
      return false;
    };
    if (a.startsWith("example:")) {
      const ex = examples.find((x) => x.id === a.slice("example:".length));
      if (ex) void openExample(ex);
      else notice = { kind: "info", text: "That example is not available here." };
      return;
    }
    switch (a) {
      case "new-project":
        newProjectOpen = true;
        break;
      case "add-screen":
        if (needDoc()) {
          if (readOnly) notice = { kind: "error", text: "Fix the errors in Problems first." };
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
    await s.replaceText(appendTemplate(s.text, source), `Add ${t.title}`);
    canvasStation = station;
    sheetScope = `station:${station}`;
    showPane("layout");
    notice = { kind: "info", text: `Added the ${station} screen (${t.title}).` };
  }

  /** The checklist's Bump button: one undoable edit of the app header (A-33). */
  async function bumpVersion(version: string): Promise<void> {
    const s = store;
    const app = view?.app;
    if (!s || !app) return;
    await s.settled();
    const next = withVersion(s.text, app.span.from, version);
    if (next === null) notice = { kind: "error", text: "Could not find the version in the app header." };
    else await s.replaceText(next, `Version ${version}`);
  }

  async function format(): Promise<void> {
    const res = await store?.format();
    if (res && !res.ok) notice = { kind: "error", text: res.message };
  }

  function onKeydown(e: KeyboardEvent): void {
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === "F1" && !mod && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      helpOpen = !helpOpen;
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
    confirmClose: () => confirmLeave("close Studio"),
  };

  async function start(): Promise<void> {
    try {
      const f = await host.initialFile();
      if (f) await open(f);
    } catch (e) {
      notice = { kind: "error", text: `Could not open file: ${e instanceof Error ? e.message : String(e)}` };
    }
    onReady?.(api);
  }

  void start();
</script>

<svelte:window onkeydown={onKeydown} />

<div class="studio" class:has-doc={store !== null}>
  <header class="topbar">
    <div class="tb-group tb-start">
      <span class="brand" title="Gembarq Studio">
        <span class="brand-mark" aria-hidden="true">G</span>
        <span class="brand-name">Gembarq Studio</span>
      </span>
      {#if store}
        {@const parts = splitFileName(file?.name ?? "Untitled")}
        <span class="doc-title" title={file?.path ?? file?.name}>
          <span class="doc-name">{parts.stem}</span>{#if parts.ext}<span class="doc-ext">{parts.ext}</span>{/if}
          {#if untitled}<span class="tag not-saved" title="Not saved to disk yet. Save asks where.">not saved</span>{/if}
          {#if dirty}<span class="dirty-dot" aria-label="Unsaved changes" role="img"></span>{/if}
        </span>
      {/if}
      <span class="tb-divider" aria-hidden="true"></span>
      <div class="btn-row" role="group" aria-label="File">
        <FileMenu
          hasDoc={store !== null}
          canFormat={store !== null && !readOnly}
          recent={host.openPath ? recent.filter((r) => r.path !== file?.path) : []}
          onNewProject={() => (newProjectOpen = true)}
          onNewApp={() => void newBlank()}
          onOpen={() => void doOpen()}
          onOpenRecent={(r) => void openRecent(r)}
          onSave={() => void save()}
          onSaveAs={() => void saveAs()}
          onDocs={store && host.writeDocs ? () => void exportDocs() : undefined}
          onFormat={() => void format()}
        />
        <button class="icon-btn" aria-label="Save" title="Save (Ctrl+S)" onclick={() => save()} disabled={!store}><Icon name="save" /></button>
      </div>
      <span class="tb-divider" aria-hidden="true"></span>
      <div class="btn-row" role="group" aria-label="Edit">
        <button class="icon-btn" aria-label="Undo" onclick={() => store?.undo()} disabled={!canUndo} title={store?.undoTitle ? `Undo ${store.undoTitle} (Ctrl+Z)` : "Undo (Ctrl+Z)"}><Icon name="undo" /></button>
        <button class="icon-btn" aria-label="Redo" onclick={() => store?.redo()} disabled={!canRedo} title={store?.redoTitle ? `Redo ${store.redoTitle} (Ctrl+Y or Ctrl+Shift+Z)` : "Redo (Ctrl+Y or Ctrl+Shift+Z)"}><Icon name="redo" /></button>
      </div>
    </div>

    {#if store}
      <div class="tb-group tb-center">
        <div class="nav-tabs" role="tablist" aria-label="Places">
          {#each [["layout", "Layout", "layout", "Arrange the screens"], ["events", "Events", "events", "What happens when"], ["diagrams", "Diagrams", "diagram", "See how the app flows: app map, swimlanes, flowcharts"], ["preview", "Preview", "preview", "Run the app with mock data"]] as [id, label, icon, tip] (id)}
            <button
              role="tab"
              aria-selected={pane === id && !codeOnly}
              class:active={pane === id && !codeOnly}
              title={tip}
              onclick={() => showPane(id as typeof pane)}
            ><Icon name={icon as "layout"} size={15} /><span>{label}</span></button>
          {/each}
          <button role="tab" aria-selected={codeOnly} class:active={codeOnly} title="The whole file as text" onclick={showCode}><Icon name="code" size={15} /><span>Code</span></button>
        </div>
      </div>
    {/if}

    <div class="tb-group tb-end">
      {#if store && !codeOnly && !previewing}
        <button
          class="btn toggle code-below"
          aria-pressed={viewMode === "split"}
          title={viewMode === "split" ? "Hide the code under the editor" : "Show the code under the editor, kept in step with it"}
          onclick={() => setViewMode(viewMode === "split" ? "design" : "split")}><Icon name="code" size={15} /><span>Code below</span></button>
      {/if}
      <button
        class="icon-btn"
        aria-label="Compact layout"
        aria-pressed={density === "compact"}
        class:on={density === "compact"}
        title={density === "compact" ? "Compact layout is on (smaller controls). Click for the roomy layout." : "Compact layout: smaller controls for small monitors"}
        onclick={toggleDensity}><Icon name="collapse" /></button>
      <HelpMenu
        guides={GUIDES}
        {examples}
        bind:open={helpOpen}
        onGuide={startGuide}
        onSigning={() => openSigning()}
        onShortcuts={() => (shortcutsOpen = true)}
        onExample={(ex) => void openExample(ex)}
        onAbout={() => (aboutOpen = true)}
      />
      <button class="icon-btn" aria-label={themeLabel} title="{themeLabel}. Click to switch." onclick={cycleTheme}>
        <Icon name={themePref === "system" ? "sparkle" : theme === "dark" ? "moon" : "sun"} />
      </button>
      {#if store}
        <button class="btn primary" onclick={() => (publishing = true)} title="Build, sign and publish a package"><Icon name="publish" size={15} /><span>Publish…</span></button>
      {/if}
    </div>
  </header>

  {#if conflict}
    <div class="banner warn" role="alert">
      <Icon name="warning" />
      <span class="banner-text">{file?.name} changed on disk.</span>
      <button class="btn" onclick={() => conflict && reloadFrom(conflict)}>Reload (discard my changes)</button>
      <button class="btn" onclick={keepMine}>Keep mine</button>
    </div>
  {/if}
  {#if recovery && store}
    <div class="banner info recovery" role="alert">
      <Icon name="info" />
      <span class="banner-text">
        Unsaved changes to <b>{recovery.name}</b> from {whenLabel(recovery.at)} were kept when Studio closed.
        {#if file && recovery.baseText !== file.text}The file has changed on disk since then.{/if}
      </span>
      <button class="btn primary" onclick={restoreDraft}>Restore</button>
      <button class="btn" onclick={discardDraft}>Discard</button>
    </div>
  {/if}
  {#if store && readOnly}
    <div class="banner danger" role="status">
      <Icon name="error" />
      <span class="banner-text">Text has errors — fix to resume visual editing.</span>
      {#if firstError}<button class="btn" onclick={() => firstError && reveal(firstError)}>Go to line {lineOf(firstError.span.from)}</button>{/if}
    </div>
  {/if}
  {#if notice}
    <div class="banner {notice.kind === 'error' ? 'danger' : 'info'} notice" role={notice.kind === "error" ? "alert" : "status"}>
      <Icon name={notice.kind === "error" ? "error" : "check"} />
      <span class="banner-text">{notice.text}</span>
      <button class="icon-btn small" aria-label="Dismiss" title="Dismiss" onclick={() => (notice = null)}><Icon name="close" size={14} /></button>
    </div>
  {/if}

  {#if store && view && snapshot}
    <main
      class="panes"
      class:previewing
      style:--left-w="{layout.leftOpen ? layout.leftWidth : 0}px"
      style:--right-w="{inspectorShown ? layout.rightWidth : 0}px"
    >
      <nav class="activity-bar" aria-label="Panels">
        <button
          class="activity"
          class:on={layout.leftOpen}
          aria-pressed={layout.leftOpen}
          aria-label="Outline"
          title="Outline (Ctrl+B)"
          onclick={() => setLayout({ ...layout, leftOpen: !layout.leftOpen })}><Icon name="outline" size={18} /></button>
        <button
          class="activity"
          class:on={layout.bottomOpen && bottomTab === "problems"}
          aria-pressed={layout.bottomOpen && bottomTab === "problems"}
          aria-label="Show problems"
          title="Problems"
          onclick={() => openTab("problems", true)}><Icon name="problems" size={18} />{#if errorCount > 0}<span class="activity-badge">{errorCount}</span>{/if}</button>
        <span class="spacer"></span>
        <button
          class="activity"
          class:on={inspectorShown}
          aria-pressed={inspectorShown}
          aria-label="Inspector"
          title="Inspector (Ctrl+Alt+B). It also opens when you pick something."
          disabled={previewing}
          onclick={() => showInspector(!inspectorShown)}><Icon name="inspector" size={18} /></button>
      </nav>
      <div class="side left" hidden={!layout.leftOpen}>
        <div class="panel-header">
          {#if pane === "layout" && !codeOnly}
            <div class="left-tabs" role="tablist" aria-label="Left column">
              <button role="tab" aria-selected={!widgetsShown} class:active={!widgetsShown} onclick={() => setLayout({ ...layout, leftTab: "outline" })}>Outline</button>
              <button role="tab" aria-selected={widgetsShown} class:active={widgetsShown} onclick={() => setLayout({ ...layout, leftTab: "widgets" })}>Widgets</button>
            </div>
          {:else}
            <h2 class="panel-title">Outline</h2>
          {/if}
          <span class="spacer"></span>
          {#if !widgetsShown}
            <button class="icon-btn small" aria-label="Collapse all" title="Collapse all" onclick={() => (collapsed = new Set(outline.filter((o) => o.children.length).map((o) => o.key)))}><Icon name="collapse" size={14} /></button>
          {/if}
          <button class="icon-btn small" aria-label="Hide outline" title="Hide the left column (Ctrl+B)" onclick={() => setLayout({ ...layout, leftOpen: false })}><Icon name="panel-left" size={14} /></button>
        </div>
        {#if widgetsShown}
          <WidgetPalette handlers={paletteHandlers} />
        {:else}
          <ProjectTree items={outline} selected={selectedPath} {collapsed} onSelect={onSelectItem} {onToggle} counts={placed.byStation} onAdd={startAdd} />
        {/if}
        <!-- A focusable separator is the ARIA window-splitter pattern (drag or arrow keys). -->
        <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
        <div
          class="resize-x right-edge"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize outline"
          aria-valuenow={layout.leftWidth}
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
        style:--bottom-h="{layout.bottomHeight}px"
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
                {run}
                onSelect={(p) => pick(p)}
                onStation={(n) => {
                  canvasStation = n;
                  sheetScope = `station:${n}`;
                }}
                onAddScreen={() => (templatesOpen = true)}
                paletteOpen={layout.leftOpen && widgetsShown}
                onTogglePalette={togglePalette}
                bind:inserter={paletteHandlers}
              />
            {:else}
              <div class="empty-state small">
                <span class="empty-icon" aria-hidden="true"><Icon name="station" size={28} /></span>
                <p class="empty-title">No stations yet</p>
                <p class="muted canvas-empty">Start from a working screen, or write one in the code view.</p>
                <button class="btn primary" disabled={readOnly} onclick={() => (templatesOpen = true)}><Icon name="plus" size={14} /> Add a screen…</button>
              </div>
            {/if}
          {:else if pane === "events"}
            <EventSheet {view} scope={sheetScope} selected={selectedPath} {readOnly} {run} onSelect={(p) => pick(p)} onRunEvent={readOnly ? undefined : (sc, i, values) => void runFromSheet(sc, i, values)} onScope={(sc) => {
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
                bind:simOpen={layout.simOpen}
                bind:liveApply={layout.liveApply}
              />
            {/key}
          {/if}
        </div>
        {#if previewing && !layout.bottomOpen}
          <!-- The last line the Timeline shows by default (info and up). -->
          {@const last = logRows.findLast((r) => r.level !== "debug")}
          <div class="preview-strip">
            <div class="bottom-tabs strip-tabs" role="tablist" aria-label="Preview output">
              <button role="tab" aria-selected="false" title="Open the panel on Problems" onclick={() => openTab("problems")}>
                <Icon name="problems" size={14} />Problems <span class="tab-count" class:err={errorCount > 0} class:warn={errorCount === 0 && warningCount > 0}>{errorCount + warningCount}</span>
              </button>
              <button role="tab" aria-selected="false" title="Open the panel on the timeline" onclick={() => openTab("timeline")}>
                <Icon name="log" size={14} />Timeline{#if logProblems > 0}<span class="tab-count" class:err={logErrors > 0} class:warn={logErrors === 0}>{logProblems}</span>{/if}
              </button>
            </div>
            <button class="strip-last lvl-{last?.level ?? 'none'}" title="Open the timeline" onclick={() => openTab("timeline")}>
              {#if last}<b>{last.level}</b> {last.msg}{:else}<span class="muted">The app's log lines show here.</span>{/if}
            </button>
            <button class="icon-btn small" aria-label="Open panel" title="Open the panel (Ctrl+J)" onclick={() => openTab(bottomTab)}><Icon name="chevron-up" size={14} /></button>
          </div>
        {/if}
        <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
        <div
          class="resize-y"
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize bottom panel"
          aria-valuenow={layout.bottomHeight}
          aria-valuemin={LIMITS.bottom.min}
          aria-valuemax={LIMITS.bottom.max}
          tabindex="0"
          hidden={!layout.bottomOpen || codeOnly}
          onpointerdown={(e) => startResize(e, "bottom")}
          onkeydown={(e) => resizeKey(e, "bottom")}
        ></div>
        <section class="bottom-panel" aria-label="Bottom panel" hidden={!layout.bottomOpen}>
          <div class="bottom-tabs" role="tablist" aria-label="Bottom panel tabs">
            {#if !previewing}
              <button role="tab" aria-selected={bottomTab === "code"} class:active={bottomTab === "code"} onclick={() => openTab("code")}><Icon name="code" size={14} />Code</button>
            {/if}
            <button role="tab" aria-selected={bottomTab === "problems"} class:active={bottomTab === "problems"} onclick={() => openTab("problems")}>
              <Icon name="problems" size={14} />Problems <span class="tab-count" class:err={errorCount > 0} class:warn={errorCount === 0 && warningCount > 0}>{errorCount + warningCount}</span>
            </button>
            {#if previewOpened}
              <button role="tab" aria-selected={bottomTab === "timeline"} class:active={bottomTab === "timeline"} onclick={() => openTab("timeline")}>
                <Icon name="log" size={14} />Timeline{#if logProblems > 0}<span class="tab-count" class:err={logErrors > 0} class:warn={logErrors === 0}>{logProblems}</span>{/if}
              </button>
            {/if}
            <span class="spacer"></span>
            <button class="icon-btn small" aria-label="Close panel" title="Close panel (Ctrl+J)" onclick={() => setLayout(toggleBottom(layout))}><Icon name="close" size={14} /></button>
          </div>
          <section class="text-pane" hidden={bottomTab !== "code"} bind:this={editorHost} aria-label="Text view"></section>
          {#if bottomTab === "problems"}
            <Problems diagnostics={snapshot.diagnostics} {lineOf} onReveal={reveal} {onFix} {readOnly} {strict} onStrict={setStrict} onExplain={(d) => (explainCode = d.code)} />
          {/if}
          {#if previewOpened}
            <div class="trace-slot" hidden={bottomTab !== "timeline"}>
              <Timeline
                logs={logRows}
                trace={traceRows}
                bind:engine={layout.engineDetails}
                onClear={() => {
                  logRows = [];
                  traceRows = [];
                }}
                traceTarget={(r) => (r.source === "runtime" && view ? traceTarget(view, r.kind, r.detail) : null)}
                logTarget={(r) => (view ? logTarget(view, r.fields) : null)}
                onJump={jumpFromTrace}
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
          aria-label="Resize inspector"
          aria-valuenow={layout.rightWidth}
          aria-valuemin={LIMITS.right.min}
          aria-valuemax={LIMITS.right.max}
          tabindex="0"
          onpointerdown={(e) => startResize(e, "right")}
          onkeydown={(e) => resizeKey(e, "right")}
        ></div>
        <div class="panel-header">
          <h2 class="panel-title">Inspector</h2>
          <button class="icon-btn small" aria-label="Hide inspector" title="Hide the Inspector (Ctrl+Alt+B). It opens again when you pick something." onclick={() => showInspector(false)}><Icon name="panel-right" size={14} /></button>
        </div>
        {#if !previewing}<Inspector
            {view}
            {selection}
            {readOnly}
            {run}
            onAskHelper={helperReady ? (ev, scope) => openHelper(ev.span, scope === "app" ? null : scope, `on ${ev.triggerSrc}`) : undefined}
            {adding}
            onAdd={startAdd}
            onCancelAdd={() => (adding = null)}
          />{/if}
      </div>
    </main>
    <footer class="status-bar" aria-label="Status">
      <span class="status-item" class:dirty={dirty || untitled}>
        <span class="status-dot" aria-hidden="true"></span>{untitled ? "Not saved yet" : dirty ? "Unsaved changes" : "Saved"}
      </span>
      <button
        class="status-item status-problems"
        class:err={errorCount > 0}
        class:warn={errorCount === 0 && warningCount > 0}
        aria-label="Problems: {errorCount} {errorCount === 1 ? "error" : "errors"}, {warningCount} {warningCount === 1 ? "warning" : "warnings"}"
        title="Show problems"
        onclick={() => openTab("problems", true)}><Icon name="error" size={13} /> {errorCount}<Icon name="warning" size={13} /> {warningCount}</button>
      {#if pane !== "preview" && shownStation}<span class="status-item"><Icon name="station" size={13} />{shownStation}</span>{/if}
      <span class="spacer"></span>
      <span class="status-item muted keys"><kbd>Ctrl</kbd><kbd>B</kbd> outline <kbd>Ctrl</kbd><kbd>J</kbd> panel <kbd>Ctrl</kbd><kbd>/</kbd> all shortcuts <kbd>F1</kbd> help</span>
      <span
        class="status-item mode"
        title={host.kind === "tauri" ? "Files are read and saved on this computer." : host.kind === "browser" ? "Running in a browser for development; files go through the browser's file access." : "A demo session: files stay in this tab and are lost when it closes."}
      >{host.kind === "tauri" ? "Desktop app" : host.kind === "browser" ? "Browser (dev mode)" : "Demo: files stay in this tab"}</span>
    </footer>
    {#if unsavedAsk}
      <UnsavedDialog fileName={file?.name ?? "Untitled"} action={unsavedAsk.action} onChoose={answerUnsaved} />
    {/if}
    {#if publishing && store}
      <PublishDialog
        {host}
        sourceName={file?.name ?? "app.gembarq"}
        source={async () => {
          await store?.settled();
          return store?.text ?? "";
        }}
        hasErrors={snapshot.diagnostics.some((d) => d.severity === "error")}
        onClose={() => (publishing = false)}
        {view}
        {errorCount}
        mocks={async () => (await docHost.readCompanion?.(file?.path ?? "", mocksFileName(file?.name ?? "app.gembarq"))) ?? null}
        onBump={bumpVersion}
        onSetupSigning={() => openSigning(true)}
        onPublished={() => (published = true)}
      />
    {/if}
  {:else}
    <main class="empty">
      <div class="welcome">
        <div class="welcome-head">
          <span class="brand-mark large" aria-hidden="true">G</span>
          <div>
            <h1>Welcome to Gembarq Studio</h1>
            <p class="muted">Design station screens, events and mock data.</p>
          </div>
        </div>
        <div class="welcome-cols">
          <section class="welcome-col" aria-labelledby="welcome-start">
            <h2 id="welcome-start" class="welcome-h">Start</h2>
            <div class="start-list">
              <button class="start-item featured" onclick={() => (newProjectOpen = true)}>
                <Icon name="folder" size={18} /><span><b>New project…</b><small>An app in its own folder, ready for Git</small></span>
              </button>
              <button class="start-item" onclick={() => newBlank()}>
                <Icon name="plus" size={18} /><span><b>New app</b><small>Blank and unsaved; Save asks where</small></span>
              </button>
              <button class="start-item" onclick={doOpen}>
                <Icon name="open" size={18} /><span><b>Open…</b><small>A <code>.gembarq</code> file (Ctrl+O)</small></span>
              </button>
            </div>
            {#if examples.length > 0}
              <h2 id="welcome-examples" class="welcome-h">Open an example</h2>
              <ul class="start-list" aria-labelledby="welcome-examples">
                {#each examples as ex (ex.id)}
                  <li>
                    <button class="start-item" onclick={() => openExample(ex)}>
                      <Icon name="station" size={18} /><span><b>{ex.title}</b><small>{ex.blurb}</small></span>
                    </button>
                  </li>
                {/each}
              </ul>
            {/if}
          </section>
          <section class="welcome-col" aria-labelledby="welcome-recent">
            {#if leftDrafts.length > 0}
              <h2 id="welcome-drafts" class="welcome-h">Unsaved work</h2>
              <ul class="recent-list" aria-labelledby="welcome-drafts">
                {#each leftDrafts as d (d.path + d.name)}
                  <li>
                    <button class="recent-item draft" title={d.path || "Never saved"} onclick={() => openDraft(d)}>
                      <b>{d.name}</b><small class="muted">Kept {whenLabel(d.at)}{d.path ? ` · ${shortFolder(d.path)}` : " · never saved"}</small>
                    </button>
                  </li>
                {/each}
              </ul>
            {/if}
            <h2 id="welcome-recent" class="welcome-h">Recent</h2>
            {#if host.openPath && recent.length > 0}
              <ul class="recent-list">
                {#each recent as r (r.path)}
                  <li>
                    <button class="recent-item" title={r.path} onclick={() => openRecent(r)}>
                      <b>{r.name}</b><small class="muted">{shortFolder(r.path)}</small>
                    </button>
                    <button class="icon-btn small" aria-label="Remove {r.name} from Recent" title="Remove from Recent" onclick={() => forgetRecent(r.path)}><Icon name="close" size={12} /></button>
                  </li>
                {/each}
              </ul>
            {:else}
              <p class="muted recent-empty">{host.openPath ? "Files you open show up here." : "Recent files need the desktop app."}</p>
            {/if}
            <h2 id="welcome-guides" class="welcome-h">Learn step by step</h2>
            <ul class="recent-list guide-list" aria-labelledby="welcome-guides">
              {#each GUIDES as g (g.id)}
                <li>
                  <button class="recent-item" onclick={() => startGuide(g.id)}>
                    <b>{g.title}</b><small class="muted">{g.blurb}</small>
                  </button>
                </li>
              {/each}
            </ul>
            <ul class="welcome-tips muted">
              <li><Icon name="layout" size={14} /> <b>Layout</b> — drag widgets onto the screen</li>
              <li><Icon name="events" size={14} /> <b>Events</b> — pick what happens and when</li>
              <li><Icon name="preview" size={14} /> <b>Preview</b> — run it against mock APIs</li>
            </ul>
          </section>
        </div>
      </div>
    </main>
  {/if}
  {#if shortcutsOpen}
    <ShortcutsDialog onClose={() => (shortcutsOpen = false)} />
  {/if}
  {#if guide}
    <GuidePanel {guide} ctx={guideCtx} onAction={runGuideAction} onClose={() => (guideId = null)} />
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
  {#if explainCode}
    <ExplainDialog code={explainCode} load={(c) => engine.explain(c)} onClose={() => (explainCode = null)} />
  {/if}
  {#if aboutOpen}
    <AboutDialog {host} {version} onClose={() => (aboutOpen = false)} />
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
</div>
