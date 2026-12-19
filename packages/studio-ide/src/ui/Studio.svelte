<script lang="ts">
  import { onDestroy } from "svelte";
  import type { DiagnosticView, EditCommand, Snapshot } from "@gigiui/ir-types/edit";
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
  import ProjectTree from "./ProjectTree.svelte";
  import type { StudioApi } from "./api.js";
  import TraceViewer from "./TraceViewer.svelte";
  import type { TraceRow } from "../preview/session.js";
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
  const previewing = $derived(pane === "preview");
  /** The code editor isn't offered beside the preview; its tab falls back to the trace. */
  const bottomTab = $derived<BottomTab>(previewing && layout.bottomTab === "code" ? "trace" : layout.bottomTab);
  const codeOnly = $derived(layout.codeOnly && !previewing);
  const viewMode = $derived<ViewMode>(viewModeOf(layout));
  const showText = $derived(layout.bottomOpen && bottomTab === "code");
  const errorCount = $derived(snapshot?.diagnostics.filter((d) => d.severity !== "warning").length ?? 0);
  const warningCount = $derived((snapshot?.diagnostics.length ?? 0) - errorCount);

  // Entering the preview shows its trace; leaving it brings the code back.
  let wasPreviewing = false;
  $effect(() => {
    const now = previewing;
    if (now === wasPreviewing) return;
    wasPreviewing = now;
    const tab = layout.bottomTab;
    if (now && tab !== "trace") layout.bottomTab = "trace";
    else if (!now && tab === "trace") layout.bottomTab = "code";
  });

  function setLayout(next: typeof layout): void {
    layout = next;
    queueMicrotask(() => textView?.view.requestMeasure());
  }

  function setViewMode(mode: ViewMode): void {
    if (previewing && mode !== "design") pane = "layout";
    setLayout(withViewMode(layout, mode));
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
  const title = $derived(`${dirty ? "● " : ""}${file?.name ?? "Untitled"} — GIGI Studio`);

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
    if (dirty && !confirmDiscard()) return;
    const f = await host.openDialog();
    if (f) await open(f);
  }

  function confirmDiscard(): boolean {
    return typeof window.confirm !== "function" || window.confirm("Discard unsaved changes?");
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
  <header class="toolbar">
    <span class="brand">GIGI Studio</span>
    <button onclick={doOpen}>Open…</button>
    <button onclick={() => save()} disabled={!store}>Save</button>
    <button onclick={saveAs} disabled={!store}>Save As…</button>
    <span class="sep"></span>
    <button onclick={() => store?.undo()} disabled={!canUndo} title={store?.undoTitle ? `Undo ${store.undoTitle}` : "Undo"}>Undo</button>
    <button onclick={() => store?.redo()} disabled={!canRedo} title={store?.redoTitle ? `Redo ${store.redoTitle}` : "Redo"}>Redo</button>
    <button onclick={format} disabled={!store || readOnly}>Format</button>
    <span class="sep"></span>
    <button onclick={() => (pane = "preview")} disabled={!store}>▶ Preview</button>
    <button onclick={() => (publishing = true)} disabled={!store}>Publish…</button>
    <span class="spacer"></span>
    {#if store}
      <div class="segmented view-mode" role="radiogroup" aria-label="View mode">
        {#each [["design", "Design", "Visual editor only"], ["split", "Split", "Visual editor with code below"], ["code", "Code", "Code only"]] as [id, label, hint] (id)}
          <button role="radio" aria-checked={viewMode === id} class:active={viewMode === id} title={hint} onclick={() => setViewMode(id as ViewMode)}>{label}</button>
        {/each}
      </div>
    {/if}
  </header>

  {#if conflict}
    <div class="banner conflict" role="alert">
      <span>{file?.name} changed on disk.</span>
      <button onclick={() => conflict && reloadFrom(conflict)}>Reload (discard my changes)</button>
      <button onclick={keepMine}>Keep mine</button>
    </div>
  {/if}
  {#if store && readOnly}
    <div class="banner errors" role="status">
      Text has errors — fix to resume visual editing.
      {#if firstError}<button class="link" onclick={() => firstError && reveal(firstError)}>Go to line {lineOf(firstError.span.from)}</button>{/if}
    </div>
  {/if}
  {#if notice}
    <div class="notice {notice.kind}" role={notice.kind === "error" ? "alert" : "status"}>
      {notice.text} <button class="link" aria-label="Dismiss" onclick={() => (notice = null)}>×</button>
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
          onclick={() => setLayout({ ...layout, leftOpen: !layout.leftOpen })}>☰</button>
        <button
          class="activity"
          class:on={layout.bottomOpen && bottomTab === "problems"}
          aria-pressed={layout.bottomOpen && bottomTab === "problems"}
          aria-label="Show problems"
          title="Problems"
          onclick={() => openTab("problems", true)}>⚠{#if errorCount > 0}<span class="activity-badge">{errorCount}</span>{/if}</button>
        <span class="spacer"></span>
        <button
          class="activity"
          class:on={layout.rightOpen}
          aria-pressed={layout.rightOpen}
          aria-label="Inspector"
          title="Inspector (Ctrl+Alt+B)"
          disabled={previewing}
          onclick={() => setLayout({ ...layout, rightOpen: !layout.rightOpen })}>◧</button>
      </nav>
      <div class="side left" hidden={!layout.leftOpen}>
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
        <div class="pane-tabs" role="tablist" aria-label="Visual panes" hidden={codeOnly}>
          <button role="tab" aria-selected={pane === "layout"} class:active={pane === "layout"} onclick={() => (pane = "layout")}>Layout</button>
          <button role="tab" aria-selected={pane === "events"} class:active={pane === "events"} onclick={() => (pane = "events")}>Events</button>
          <button role="tab" aria-selected={pane === "preview"} class:active={pane === "preview"} onclick={() => (pane = "preview")}>Preview</button>
        </div>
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
                sourceFile={file?.name ?? "app.gigiui"}
                {run}
                onSelect={(p) => select(p)}
                onStation={(n) => (canvasStation = n)}
              />
            {:else}
              <p class="muted canvas-empty">No stations yet. Add one in the code view.</p>
            {/if}
          {:else if pane === "events"}
            <EventSheet {view} scope={sheetScope} selected={selectedPath} {readOnly} {run} onSelect={(p) => select(p)} onScope={(sc) => (sheetScope = sc)} />
          {/if}
          {#if previewOpened}
            {#key store}
              <PreviewPane
                hidden={pane !== "preview"}
                {store}
                {host}
                filePath={file?.path ?? "app.gigiui"}
                sourceFile={file?.name ?? "app.gigiui"}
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
              <button role="tab" aria-selected={bottomTab === "code"} class:active={bottomTab === "code"} onclick={() => openTab("code")}>Code</button>
            {/if}
            <button role="tab" aria-selected={bottomTab === "problems"} class:active={bottomTab === "problems"} onclick={() => openTab("problems")}>
              Problems <span class="tab-count" class:err={errorCount > 0}>{errorCount + warningCount}</span>
            </button>
            {#if previewOpened}
              <button role="tab" aria-selected={bottomTab === "trace"} class:active={bottomTab === "trace"} onclick={() => openTab("trace")}>Trace</button>
            {/if}
            <span class="spacer"></span>
            <button class="icon" aria-label="Close panel" title="Close panel (Ctrl+J)" onclick={() => setLayout(toggleBottom(layout))}>✕</button>
          </div>
          <section class="text-pane" hidden={bottomTab !== "code"} bind:this={editorHost} aria-label="Text view"></section>
          {#if bottomTab === "problems"}
            <Problems diagnostics={snapshot.diagnostics} {lineOf} onReveal={reveal} {onFix} {readOnly} />
          {/if}
          {#if previewOpened}
            <div class="trace-slot" hidden={bottomTab !== "trace"}>
              <TraceViewer rows={traceRows} onClear={() => (traceRows = [])} />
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
        {#if !previewing}<Inspector {view} {selection} {readOnly} {run} />{/if}
      </div>
    </main>
    <footer class="status-bar" aria-label="Status">
      <span class="file" data-dirty={dirty}>{file?.name ?? "Untitled"}</span>
      <span class="muted">{dirty ? "● Unsaved" : "Saved"}</span>
      <button
        class="status-problems"
        class:err={errorCount > 0}
        aria-label="Problems: {errorCount} errors, {warningCount} warnings"
        title="Show problems"
        onclick={() => openTab("problems", true)}>⊘ {errorCount} &nbsp;⚠ {warningCount}</button>
      {#if pane !== "preview" && shownStation}<span class="muted">Station {shownStation}</span>{/if}
      <span class="spacer"></span>
      <span class="muted">Ctrl+B outline · Ctrl+J panel · Ctrl+Alt+B inspector</span>
      <span class="mode">{host.kind === "tauri" ? "Desktop" : host.kind === "browser" ? "Browser dev mode" : "Memory"}</span>
    </footer>
      {#if publishing && store}
      <PublishDialog
        {host}
        sourceName={file?.name ?? "app.gigiui"}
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
      <p>Open a <code>.gigiui</code> file to start.</p>
      <button onclick={doOpen}>Open…</button>
    </main>
  {/if}
</div>
