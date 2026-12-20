<script lang="ts">
  import { onDestroy } from "svelte";
  import type { DiagnosticView, EditCommand, Snapshot } from "@gembarq/ir-types/edit";
  import { DocumentStore } from "../document/store.js";
  import type { EngineClient } from "../engine/client.js";
  import { createTextView, type TextView } from "../editor/text-view.js";
  import type { ExternalChange, StudioFile, StudioHost } from "../host.js";
  import { ancestorKeys, buildOutline, indexView, selectionAt, type OutlineItem } from "../model/outline.js";
  import EventSheet from "./EventSheet.svelte";
  import Inspector from "./Inspector.svelte";
  import LayoutCanvas from "./LayoutCanvas.svelte";
  import PreviewPane from "./PreviewPane.svelte";
  import Problems from "./Problems.svelte";
  import PublishDialog from "./PublishDialog.svelte";
  import UnsavedDialog, { type UnsavedChoice } from "./UnsavedDialog.svelte";
  import ProjectTree from "./ProjectTree.svelte";
  import type { StudioApi } from "./api.js";
  import TraceViewer from "./TraceViewer.svelte";
  import Icon from "./Icon.svelte";
  import { historyKeyOf, isTextEntry } from "./keys.js";
  import { loadTheme, nextTheme, resolveTheme, saveTheme, systemTheme, type Theme, type ThemePref } from "./theme.js";
  import type { TraceRow } from "../preview/session.js";
  import { traceTarget } from "../model/trace-link.js";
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
  }

  let { host, engine, onReady, onTitle, previewUrl = "preview.html" }: Props = $props();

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
  /** Visual pane in the middle column; the text view sits below it unless hidden. */
  let pane = $state<"layout" | "events" | "preview">("layout");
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
  function cycleTheme(): void {
    themePref = nextTheme(themePref);
    saveTheme(themePref);
  }
  const themeLabel = $derived(themePref === "system" ? `Theme: follow the system (${theme})` : `Theme: ${themePref}`);
  const previewing = $derived(pane === "preview");
  /** The code editor isn't offered beside the preview; its tab falls back to the trace. */
  const bottomTab = $derived<BottomTab>(previewing && layout.bottomTab === "code" ? "trace" : layout.bottomTab);
  const codeOnly = $derived(layout.codeOnly && !previewing);
  const viewMode = $derived<ViewMode>(viewModeOf(layout));
  const showText = $derived(layout.bottomOpen && bottomTab === "code");
  const errorCount = $derived(snapshot?.diagnostics.filter((d) => d.severity !== "warning").length ?? 0);
  const warningCount = $derived((snapshot?.diagnostics.length ?? 0) - errorCount);

  // Entering the preview shows its trace (opening the bottom panel if needed); leaving it
  // brings back the code tab and the panel as it was.
  let wasPreviewing = false;
  let bottomBeforePreview: boolean | null = null;
  $effect(() => {
    const now = previewing;
    if (now === wasPreviewing) return;
    wasPreviewing = now;
    const tab = layout.bottomTab;
    if (now) {
      bottomBeforePreview = layout.bottomOpen;
      if (tab !== "trace") layout.bottomTab = "trace";
      if (!layout.bottomOpen) layout.bottomOpen = true;
    } else {
      if (tab === "trace") layout.bottomTab = "code";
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

  /** Primary navigation: in Code mode a visual tab brings the visual pane back above the code. */
  function showPane(next: "layout" | "events" | "preview"): void {
    pane = next;
    if (layout.codeOnly && next !== "preview") setLayout(withViewMode(layout, "split"));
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

  async function open(f: StudioFile): Promise<void> {
    teardown();
    const s = await DocumentStore.open(engine, `file:///${encodeURI(f.path.replace(/\\/g, "/").replace(/^\//, ""))}`, f.text);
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
      }
      refreshStatus(s);
    });
    unwatch = host.watch(f.path, onExternalChange);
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

  /** A trace row was clicked: show its handler (Events) or the thing it names (Layout). */
  function jumpFromTrace(path: string): void {
    const sel = selectionAt(index, path)?.selection;
    // Leaving the preview this way keeps the trace open below.
    wasPreviewing = false;
    bottomBeforePreview = null;
    pane = sel?.kind === "event" ? "events" : "layout";
    if (layout.codeOnly) setLayout(withViewMode(layout, "split"));
    select(path);
  }

  /** `mes_station_rest.gembarq` → stem and extension, so the stem keeps the room (A-32). */
  function splitFileName(name: string): { stem: string; ext: string } {
    const i = name.lastIndexOf(".");
    return i > 0 ? { stem: name.slice(0, i), ext: name.slice(i) } : { stem: name, ext: "" };
  }

  function onSelectItem(item: OutlineItem): void {
    if (item.path) select(item.path);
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
    return true;
  }

  function answerUnsaved(choice: UnsavedChoice): void {
    const ask = unsavedAsk;
    unsavedAsk = null;
    ask?.resolve(choice);
  }

  async function save(): Promise<boolean> {
    if (!store || !file) return false;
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

  async function saveAs(): Promise<void> {
    if (!store || !file) return;
    await store.settled();
    const text = store.text;
    const f = await host.saveAs(text, file.name);
    if (!f) return;
    store.markSaved(text);
    unwatch?.();
    file = f;
    unwatch = host.watch(f.path, onExternalChange);
    notice = { kind: "info", text: `Saved ${f.name}` };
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

  async function format(): Promise<void> {
    const res = await store?.format();
    if (res && !res.ok) notice = { kind: "error", text: res.message };
  }

  function onKeydown(e: KeyboardEvent): void {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod) return;
    const k = e.key.toLowerCase();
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
      if (e.altKey) setLayout({ ...layout, rightOpen: !layout.rightOpen });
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
    select: (p) => select(p),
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
          {#if dirty}<span class="dirty-dot" aria-label="Unsaved changes" role="img"></span>{/if}
        </span>
      {/if}
      <span class="tb-divider" aria-hidden="true"></span>
      <div class="btn-row" role="group" aria-label="File">
        <button class="icon-btn" aria-label="Open…" title="Open… (Ctrl+O)" onclick={doOpen}><Icon name="open" /></button>
        <button class="icon-btn" aria-label="Save" title="Save (Ctrl+S)" onclick={() => save()} disabled={!store}><Icon name="save" /></button>
        <button class="icon-btn" aria-label="Save As…" title="Save As… (Ctrl+Shift+S)" onclick={saveAs} disabled={!store}><Icon name="save-as" /></button>
      </div>
      <span class="tb-divider" aria-hidden="true"></span>
      <div class="btn-row" role="group" aria-label="Edit">
        <button class="icon-btn" aria-label="Undo" onclick={() => store?.undo()} disabled={!canUndo} title={store?.undoTitle ? `Undo ${store.undoTitle} (Ctrl+Z)` : "Undo (Ctrl+Z)"}><Icon name="undo" /></button>
        <button class="icon-btn" aria-label="Redo" onclick={() => store?.redo()} disabled={!canRedo} title={store?.redoTitle ? `Redo ${store.redoTitle} (Ctrl+Y or Ctrl+Shift+Z)` : "Redo (Ctrl+Y or Ctrl+Shift+Z)"}><Icon name="redo" /></button>
        <button class="icon-btn" aria-label="Format" title="Format the document" onclick={format} disabled={!store || readOnly}><Icon name="format" /></button>
      </div>
    </div>

    {#if store}
      <div class="tb-group tb-center">
        <div class="nav-tabs" role="tablist" aria-label="Visual panes">
          {#each [["layout", "Layout", "layout", "Arrange the screens"], ["events", "Events", "events", "What happens when"], ["preview", "Preview", "preview", "Run the app with mock data"]] as [id, label, icon, tip] (id)}
            <button
              role="tab"
              aria-selected={pane === id && !codeOnly}
              class:active={pane === id && !codeOnly}
              title={tip}
              onclick={() => showPane(id as typeof pane)}
            ><Icon name={icon as "layout"} size={15} /><span>{label}</span></button>
          {/each}
        </div>
      </div>
    {/if}

    <div class="tb-group tb-end">
      {#if store}
        <div class="segmented view-mode" role="radiogroup" aria-label="View mode">
          {#each [["design", "Design", "Visual editor only"], ["split", "Split", "Visual editor with code below"], ["code", "Code", "Code only"]] as [id, label, tip] (id)}
            <button role="radio" aria-checked={viewMode === id} class:active={viewMode === id} title={tip} onclick={() => setViewMode(id as ViewMode)}>{label}</button>
          {/each}
        </div>
      {/if}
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
      style:--right-w="{layout.rightOpen && !previewing ? layout.rightWidth : 0}px"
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
        <button
          class="activity"
          class:on={layout.bottomOpen && bottomTab === "code"}
          aria-pressed={layout.bottomOpen && bottomTab === "code"}
          aria-label="Show code"
          title="Code (Ctrl+J)"
          disabled={previewing}
          onclick={() => openTab("code", true)}><Icon name="code" size={18} /></button>
        <span class="spacer"></span>
        <button
          class="activity"
          class:on={layout.rightOpen && !previewing}
          aria-pressed={layout.rightOpen}
          aria-label="Inspector"
          title="Inspector (Ctrl+Alt+B)"
          disabled={previewing}
          onclick={() => setLayout({ ...layout, rightOpen: !layout.rightOpen })}><Icon name="inspector" size={18} /></button>
      </nav>
      <div class="side left" hidden={!layout.leftOpen}>
        <div class="panel-header">
          <h2 class="panel-title">Outline</h2>
          <button class="icon-btn small" aria-label="Collapse all" title="Collapse all" onclick={() => (collapsed = new Set(outline.filter((o) => o.children.length).map((o) => o.key)))}><Icon name="collapse" size={14} /></button>
          <button class="icon-btn small" aria-label="Hide outline" title="Hide outline (Ctrl+B)" onclick={() => setLayout({ ...layout, leftOpen: false })}><Icon name="panel-left" size={14} /></button>
        </div>
        <ProjectTree items={outline} selected={selectedPath} {collapsed} onSelect={onSelectItem} {onToggle} />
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
                onSelect={(p) => select(p)}
                onStation={(n) => {
                  canvasStation = n;
                  sheetScope = `station:${n}`;
                }}
              />
            {:else}
              <div class="empty-state small">
                <span class="empty-icon" aria-hidden="true"><Icon name="station" size={28} /></span>
                <p class="empty-title">No stations yet</p>
                <p class="muted canvas-empty">Add one in the code view.</p>
              </div>
            {/if}
          {:else if pane === "events"}
            <EventSheet {view} scope={sheetScope} selected={selectedPath} {readOnly} {run} onSelect={(p) => select(p)} onScope={(sc) => {
              sheetScope = sc;
              if (sc.startsWith("station:")) canvasStation = sc.slice("station:".length);
            }} />
          {/if}
          {#if previewOpened}
            {#key store}
              <PreviewPane
                hidden={pane !== "preview"}
                {store}
                {host}
                filePath={file?.path ?? "app.gembarq"}
                sourceFile={file?.name ?? "app.gembarq"}
                viewVersion={snapshot.viewVersion}
                {readOnly}
                {previewUrl}
                bind:rows={traceRows}
                bind:simOpen={layout.simOpen}
              />
            {/key}
          {/if}
        </div>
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
              <button role="tab" aria-selected={bottomTab === "trace"} class:active={bottomTab === "trace"} onclick={() => openTab("trace")}><Icon name="filter" size={14} />Trace</button>
            {/if}
            <span class="spacer"></span>
            <button class="icon-btn small" aria-label="Close panel" title="Close panel (Ctrl+J)" onclick={() => setLayout(toggleBottom(layout))}><Icon name="close" size={14} /></button>
          </div>
          <section class="text-pane" hidden={bottomTab !== "code"} bind:this={editorHost} aria-label="Text view"></section>
          {#if bottomTab === "problems"}
            <Problems diagnostics={snapshot.diagnostics} {lineOf} onReveal={reveal} {onFix} {readOnly} />
          {/if}
          {#if previewOpened}
            <div class="trace-slot" hidden={bottomTab !== "trace"}>
              <TraceViewer rows={traceRows} onClear={() => (traceRows = [])} targetOf={(r) => (r.source === "runtime" && view ? traceTarget(view, r.kind, r.detail) : null)} onJump={jumpFromTrace} />
            </div>
          {/if}
        </section>
      </div>
      <div class="side right" hidden={!layout.rightOpen || previewing}>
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
          <button class="icon-btn small" aria-label="Hide inspector" title="Hide inspector (Ctrl+Alt+B)" onclick={() => setLayout({ ...layout, rightOpen: false })}><Icon name="panel-right" size={14} /></button>
        </div>
        {#if !previewing}<Inspector {view} {selection} {readOnly} {run} />{/if}
      </div>
    </main>
    <footer class="status-bar" aria-label="Status">
      <span class="status-item" class:dirty>
        <span class="status-dot" aria-hidden="true"></span>{dirty ? "Unsaved changes" : "Saved"}
      </span>
      <button
        class="status-item status-problems"
        class:err={errorCount > 0}
        class:warn={errorCount === 0 && warningCount > 0}
        aria-label="Problems: {errorCount} errors, {warningCount} warnings"
        title="Show problems"
        onclick={() => openTab("problems", true)}><Icon name="error" size={13} /> {errorCount}<Icon name="warning" size={13} /> {warningCount}</button>
      {#if pane !== "preview" && shownStation}<span class="status-item"><Icon name="station" size={13} />{shownStation}</span>{/if}
      <span class="spacer"></span>
      <span class="status-item muted keys"><kbd>Ctrl</kbd><kbd>B</kbd> outline <kbd>Ctrl</kbd><kbd>J</kbd> panel <kbd>Ctrl</kbd><kbd>Alt</kbd><kbd>B</kbd> inspector</span>
      <span class="status-item mode">{host.kind === "tauri" ? "Desktop" : host.kind === "browser" ? "Browser dev mode" : "Memory"}</span>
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
      />
    {/if}
  {:else}
    <main class="empty">
      <div class="welcome">
        <span class="brand-mark large" aria-hidden="true">G</span>
        <h1>Welcome to Gembarq Studio</h1>
        <p class="muted">Open a <code>.gembarq</code> file to start designing screens, events and mock data.</p>
        <button class="btn primary large" onclick={doOpen}><Icon name="open" /> <span>Open…</span></button>
        <ul class="welcome-tips muted">
          <li><Icon name="layout" size={14} /> <b>Layout</b> — drag widgets onto the screen</li>
          <li><Icon name="events" size={14} /> <b>Events</b> — pick what happens and when</li>
          <li><Icon name="preview" size={14} /> <b>Preview</b> — run it against mock APIs</li>
        </ul>
        <p class="muted shortcut"><kbd>Ctrl</kbd> <kbd>O</kbd> opens a file</p>
      </div>
    </main>
  {/if}
</div>
