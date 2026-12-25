<script lang="ts">
  import { errorText, tr } from "../i18n/index.js";
  import type { DiagnosticView, Diagram, DiagramRef, DiagramStyle, Span } from "@gembarq/ir-types/edit";
  import { tick } from "svelte";
  import type { EngineClient } from "../engine/client.js";
  import { diagramSvg, groupSizes, layoutDiagram, problemsByNode, type DiagramLayout, type PlacedNode } from "../model/diagram-layout.js";
  import DiagramCanvas from "./DiagramCanvas.svelte";
  import Icon from "./Icon.svelte";
  import { leave } from "./motion.js";
  import { menu } from "./overlays.js";

  /**
   * The Diagrams pane (A-35): app map, swimlanes, one flowchart per event, state diagrams and
   * input field orders, all drawn from the current text. Read-only: edits happen in the other
   * panes or the code, and the diagrams follow.
   */
  interface Props {
    client: EngineClient;
    uri: string;
    /** Snapshot version; diagrams reload when it changes. */
    version: number;
    diagnostics: readonly DiagnosticView[];
    /** Base of exported file names. */
    fileStem: string;
    /** The station the other panes show, to start the list there. */
    station?: string | null;
    exportFile?: ((name: string, data: string | Uint8Array) => Promise<string | null>) | undefined;
    onSelectSource: (path: string) => void;
    onRevealSource: (span: Span) => void;
    /** Whether a box's source is an event or a step of one (it then opens in the Event Sheet). */
    inSheet?: (path: string) => boolean;
    /** Opens the Event Sheet on that row (A-41). */
    onOpenSheet?: (path: string) => void;
    onNotice: (kind: "info" | "error", text: string) => void;
    /** `modern` or `official` (A-37). */
    diagramStyle?: DiagramStyle;
    onStyle?: (style: DiagramStyle) => void;
  }

  let { client, uri, version, diagnostics, fileStem, station = null, exportFile, onSelectSource, onRevealSource, inSheet, onOpenSheet, onNotice, diagramStyle = "modern", onStyle }: Props = $props();

  let refs = $state.raw<DiagramRef[]>([]);
  let current = $state("map");
  // The list opens on the station the other panes show; after that the filter is the user's.
  // svelte-ignore state_referenced_locally
  let filter = $state(station ?? "all");
  let full = $state.raw<Diagram | null>(null);
  let layout = $state.raw<DiagramLayout | null>(null);
  let loading = $state(true);
  let failed = $state<string | null>(null);
  let zoom = $state(1);
  let selected = $state<string | null>(null);
  let exportOpen = $state(false);
  let viewport = $state<HTMLElement | undefined>(undefined);
  /** Folded groups per diagram, kept for the session. */
  let foldedBy = $state.raw(new Map<string, ReadonlySet<string>>());
  let fitNext = true;
  /** The diagram fits the window until the user zooms; resizing the window fits it again. */
  let autoFit = true;
  let token = 0;

  const folded = $derived(foldedBy.get(current) ?? new Set<string>());
  const sizes = $derived(full ? groupSizes(full) : new Map<string, number>());
  const groups = $derived(new Set(sizes.keys()));
  const problems = $derived(layout ? problemsByNode(layout.nodes, diagnostics) : new Map<string, "error" | "warning">());
  const currentRef = $derived(refs.find((r) => r.id === current));
  const groupNames = $derived([...new Set(refs.map((r) => r.group))]);
  const shownRefs = $derived(filter === "all" ? refs : refs.filter((r) => r.group === filter));
  const selectedNode = $derived(layout?.nodes.find((n) => n.id === selected) ?? null);

  const KIND_ICON: Record<string, string> = { map: "diagram", lanes: "layout", event: "events", state: "state", input: "field" };
  const KIND_WORD: Record<string, string> = $derived({ map: tr("App map"), lanes: tr("Swimlane"), event: tr("Event flowchart"), state: tr("State diagram"), input: tr("Field order") });

  // Reload when the text changes (debounced while typing).
  $effect(() => {
    void version;
    void uri;
    void diagramStyle;
    const t = setTimeout(() => void loadIndex(), refs.length === 0 ? 0 : 180);
    return () => clearTimeout(t);
  });

  async function loadIndex(): Promise<void> {
    try {
      const list = (await client.diagramIndex(uri)) ?? [];
      if (filter !== "all" && !list.some((r) => r.group === filter)) filter = "all";
      refs = list;
      if (!list.some((r) => r.id === current)) {
        current = list[0]?.id ?? "map";
        fitNext = true;
        selected = null;
      }
      await loadDiagram();
    } catch (e) {
      failed = errorText(e);
      loading = false;
    }
  }

  async function loadDiagram(): Promise<void> {
    const mine = ++token;
    const id = current;
    const style = diagramStyle;
    const base = await client.diagram(uri, id, [], style);
    if (mine !== token) return;
    if (!base) {
      full = null;
      layout = null;
      loading = false;
      return;
    }
    const sz = groupSizes(base);
    const keep = new Set([...(foldedBy.get(id) ?? [])].filter((g) => sz.has(g)));
    const shown = keep.size > 0 ? ((await client.diagram(uri, id, [...keep], style)) ?? base) : base;
    const hidden = new Map([...keep].map((g) => [g, sz.get(g) ?? 0]));
    const placed = await layoutDiagram(shown, hidden);
    if (mine !== token) return;
    full = base;
    layout = placed;
    failed = null;
    loading = false;
    if (selected && !placed.nodes.some((n) => n.id === selected)) selected = null;
    if (fitNext) {
      fitNext = false;
      autoFit = true;
      await tick();
      fit(true);
    }
  }

  function show(id: string): void {
    if (id === current) return;
    current = id;
    selected = null;
    fitNext = true;
    void loadDiagram();
  }

  function setFolded(next: ReadonlySet<string>): void {
    const m = new Map(foldedBy);
    m.set(current, next);
    foldedBy = m;
    void loadDiagram();
  }
  function toggle(id: string): void {
    const next = new Set(folded);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setFolded(next);
  }

  // --- Zoom ---------------------------------------------------------------------------------

  const clamp = (z: number) => Math.min(2.5, Math.max(0.2, z));
  function setZoom(z: number, at?: { x: number; y: number }): void {
    autoFit = false;
    const next = clamp(z);
    const v = viewport;
    if (!v) {
      zoom = next;
      return;
    }
    const px = at?.x ?? v.clientWidth / 2;
    const py = at?.y ?? v.clientHeight / 2;
    const cx = (v.scrollLeft + px) / zoom;
    const cy = (v.scrollTop + py) / zoom;
    zoom = next;
    void tick().then(() => {
      v.scrollLeft = cx * next - px;
      v.scrollTop = cy * next - py;
    });
  }
  /** Below this the box text is too small to read; a bigger diagram scrolls instead. */
  const READABLE = 0.55;

  /**
   * Fits the whole diagram in the window (A-41). On opening (`readable`) it does not shrink below
   * a size whose text can be read: a very wide swimlane then scrolls sideways instead.
   */
  function fit(readable = false): void {
    if (!layout || !viewport) return;
    const w = viewport.clientWidth - 16;
    const h = viewport.clientHeight - 16;
    if (w <= 0 || h <= 0) return;
    const all = Math.min(w / layout.width, h / layout.height, 1.25);
    zoom = clamp(readable ? Math.max(all, Math.min(READABLE, h / layout.height)) : all);
    if (!readable) autoFit = true;
    viewport.scrollLeft = 0;
    viewport.scrollTop = 0;
  }

  // Window or panel resized: fit again, unless the user chose a zoom.
  $effect(() => {
    const v = viewport;
    if (!v || typeof ResizeObserver === "undefined") return;
    let last = `${v.clientWidth}x${v.clientHeight}`;
    const ro = new ResizeObserver(() => {
      const now = `${v.clientWidth}x${v.clientHeight}`;
      if (now === last) return;
      last = now;
      if (autoFit) fit(true);
    });
    ro.observe(v);
    return () => ro.disconnect();
  });

  // --- Source -------------------------------------------------------------------------------

  function selectNode(n: PlacedNode): void {
    selected = n.id;
    if (n.node) onSelectSource(n.node.path);
  }
  /** Whether a box opens in the Event Sheet (else it opens in the code). */
  function sheetPath(n: PlacedNode | null): string | null {
    const p = n?.node?.path;
    return p && onOpenSheet && inSheet?.(p) ? p : null;
  }

  /** Double-click or Enter: an event's box opens its Event Sheet row, others their code (A-41). */
  function openNode(n: PlacedNode): void {
    selected = n.id;
    const p = sheetPath(n);
    if (p) onOpenSheet?.(p);
    else if (n.span) onRevealSource(n.span);
  }

  // --- Export -------------------------------------------------------------------------------

  function fileName(ext: string): string {
    const part = current.replace(/^[a-z]+:/, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const kind = current.split(":")[0] ?? "diagram";
    return `${fileStem}-${kind}${part && part !== kind ? `-${part}` : ""}.${ext}`.toLowerCase();
  }

  async function save(name: string, data: string | Uint8Array): Promise<void> {
    exportOpen = false;
    try {
      if (exportFile) {
        const where = await exportFile(name, data);
        if (where) onNotice("info", tr("Saved {1}", where));
        return;
      }
      const blob = new Blob([typeof data === "string" ? data : new Uint8Array(data)]);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      onNotice("error", tr("Could not save {1}: {2}", name, errorText(e)));
    }
  }

  async function exportSvg(): Promise<void> {
    if (layout) await save(fileName("svg"), diagramSvg(layout, currentRef?.title ?? current));
  }

  async function exportPng(): Promise<void> {
    if (!layout) return;
    const svg = diagramSvg(layout, currentRef?.title ?? current);
    try {
      const bytes = await svgToPng(svg, layout.width, layout.height, 2);
      await save(fileName("png"), bytes);
    } catch (e) {
      exportOpen = false;
      onNotice("error", tr("Could not draw the PNG: {1}", errorText(e)));
    }
  }

  async function mermaidText(): Promise<string | undefined> {
    return client.diagramMermaid(uri, current, [...folded], diagramStyle);
  }
  async function exportMermaid(): Promise<void> {
    const text = await mermaidText();
    if (text) await save(fileName("mmd"), text);
  }
  async function copyMermaid(): Promise<void> {
    exportOpen = false;
    const text = await mermaidText();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      onNotice("info", tr("Copied the Mermaid text. Paste it into a Markdown file inside ```mermaid fences."));
    } catch {
      onNotice("error", tr("The clipboard is not available here; use Save Mermaid text instead."));
    }
  }

  function svgToPng(svg: string, w: number, h: number, scale: number): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(w * scale);
        canvas.height = Math.ceil(h * scale);
        const ctx = canvas.getContext("2d");
        if (!ctx) return reject(new Error("no canvas"));
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0);
        canvas.toBlob((b) => {
          if (!b) return reject(new Error("empty image"));
          void b.arrayBuffer().then((buf) => resolve(new Uint8Array(buf)), reject);
        }, "image/png");
      };
      img.onerror = () => reject(new Error("the SVG did not load"));
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    });
  }

  let exportButton = $state<HTMLButtonElement | undefined>(undefined);

  function closeExport(refocus: boolean): void {
    exportOpen = false;
    if (refocus) exportButton?.focus();
  }

  function onPaneKey(e: KeyboardEvent): void {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    if ((e.ctrlKey || e.metaKey) && (e.key === "=" || e.key === "+")) {
      e.preventDefault();
      setZoom(zoom * 1.2);
    } else if ((e.ctrlKey || e.metaKey) && e.key === "-") {
      e.preventDefault();
      setZoom(zoom / 1.2);
    } else if ((e.ctrlKey || e.metaKey) && e.key === "0") {
      e.preventDefault();
      fit();
    }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section class="diagrams" aria-label={tr("Diagrams")} onkeydown={onPaneKey}>
  <nav class="dg-list" aria-label={tr("Diagram list")}>
    <label class="dg-filter">
      <span class="visually-hidden">{tr("Show diagrams for")}</span>
      <select bind:value={filter} title={tr("Show diagrams for one screen")}>
        <option value="all">{tr("All screens")}</option>
        {#each groupNames as g (g)}
          <option value={g}>{g === "App" ? tr("Whole app") : g}</option>
        {/each}
      </select>
    </label>
    <ul>
      {#each shownRefs as r, i (r.id)}
        {#if filter === "all" && (i === 0 || shownRefs[i - 1]?.group !== r.group)}
          <li class="dg-group" aria-hidden="true">{r.group === "App" ? tr("Whole app") : r.group}</li>
        {/if}
        <li>
          <button class="dg-item" class:active={r.id === current} aria-current={r.id === current ? "true" : undefined} title={r.title} onclick={() => show(r.id)}>
            <Icon name={(KIND_ICON[r.kind] ?? "diagram") as "diagram"} size={14} />
            <span><b>{r.kind === "map" ? tr("App map") : r.kind === "lanes" ? tr("Who does what") : r.title}</b><small>{KIND_WORD[r.kind] ?? r.kind}</small></span>
          </button>
        </li>
      {/each}
    </ul>
  </nav>

  <div class="dg-main">
    <div class="dg-toolbar">
      <h2 class="dg-title" title={currentRef?.title}>{currentRef?.title ?? tr("Diagram")}</h2>
      {#if onStyle}
        <div class="segmented dg-style" role="radiogroup" aria-label={tr("Diagram style")}>
          {#each [["modern", tr("Modern"), tr("Studio's look: coloured boxes, several answers per decision")], ["official", tr("Official"), tr("Classic flowchart: standard symbols in black and white, yes/no questions only")]] as [id, label, tip] (id)}
            <button role="radio" aria-checked={diagramStyle === id} class:active={diagramStyle === id} title={tip} onclick={() => { fitNext = true; onStyle(id as DiagramStyle); }}>{label}</button>
          {/each}
        </div>
      {/if}
      <div class="btn-row" role="group" aria-label={tr("Fold")}>
        <button class="icon-btn" aria-label={tr("Fold all")} title={tr("Fold every decision and loop")} disabled={groups.size === 0} onclick={() => setFolded(new Set(groups))}><Icon name="collapse" size={16} /></button>
        <button class="icon-btn" aria-label={tr("Unfold all")} title={tr("Show every step")} disabled={folded.size === 0} onclick={() => setFolded(new Set())}><Icon name="expand" size={16} /></button>
      </div>
      <div class="btn-row dg-zoom" role="group" aria-label={tr("Zoom")}>
        <button class="icon-btn" aria-label={tr("Zoom out")} title={tr("Zoom out (Ctrl+−)")} onclick={() => setZoom(zoom / 1.2)}><Icon name="zoom" size={16} /></button>
        <button class="dg-zoom-value" title={tr("Zoom to fit (Ctrl+0)")} aria-label={tr("Zoom to fit, now {1} percent", Math.round(zoom * 100))} onclick={() => fit()}>{Math.round(zoom * 100)}%</button>
        <button class="icon-btn" aria-label={tr("Zoom in")} title={tr("Zoom in (Ctrl++)")} onclick={() => setZoom(zoom * 1.2)}><Icon name="zoom-in" size={16} /></button>
        <button class="icon-btn" aria-label={tr("Fit")} title={tr("Fit the diagram in the window (Ctrl+0)")} onclick={() => fit()}><Icon name="fit" size={16} /></button>
      </div>
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="help-menu">
        <button class="btn" bind:this={exportButton} aria-label={tr("Export")} aria-haspopup="menu" aria-expanded={exportOpen} disabled={!layout} onclick={() => (exportOpen = !exportOpen)}><Icon name="download" size={14} /><span class="dg-word">{tr("Export")}</span></button>
        {#if exportOpen}
          <div class="help-dropdown dg-export" role="menu" tabindex="-1" aria-label={tr("Export")} use:menu={{ onClose: closeExport }} out:leave>
            <button role="menuitem" onclick={exportSvg}><Icon name="diagram" size={16} /><span><b>{tr("SVG image")}</b><small class="muted">{tr("Sharp at any size; for docs and slides")}</small></span></button>
            <button role="menuitem" onclick={exportPng}><Icon name="diagram" size={16} /><span><b>{tr("PNG image")}</b><small class="muted">{tr("For chat, email and tickets")}</small></span></button>
            <hr />
            <button role="menuitem" onclick={exportMermaid}><Icon name="code" size={16} /><span><b>{tr("Mermaid text")}</b><small class="muted">{tr("Diagram as text; GitHub and GitLab draw it")}</small></span></button>
            <button role="menuitem" onclick={copyMermaid}><Icon name="copy" size={16} /><span><b>{tr("Copy Mermaid text")}</b><small class="muted">{tr("Paste into a Markdown file")}</small></span></button>
          </div>
        {/if}
      </div>
    </div>

    {#if failed}
      <div class="empty-state small"><p class="empty-title">{tr("The diagrams could not be drawn")}</p><p class="muted">{failed}</p></div>
    {:else if layout && currentRef}
      <DiagramCanvas
        {layout}
        title={currentRef.title}
        {zoom}
        {selected}
        {folded}
        {groups}
        {problems}
        onSelect={selectNode}
        onOpen={openNode}
        onToggle={toggle}
        onZoom={(f, at) => setZoom(zoom * f, at)}
        bind:viewport
      />
    {:else if loading}
      <div class="empty-state small"><p class="muted">{tr("Drawing…")}</p></div>
    {:else}
      <div class="empty-state small">
        <span class="empty-icon" aria-hidden="true"><Icon name="diagram" size={28} /></span>
        <p class="empty-title">{tr("Nothing to draw yet")}</p>
        <p class="muted">{tr("Add a station and some events; the diagrams follow the code.")}</p>
      </div>
    {/if}

    <footer class="dg-status" aria-live="polite">
      {#if selectedNode}
        <span class="dg-sel"><b>{selectedNode.label}</b>{#if selectedNode.detail}<code>{selectedNode.detail}</code>{/if}</span>
        {#if sheetPath(selectedNode)}
          <button class="btn primary" onclick={() => { const p = sheetPath(selectedNode); if (p) onOpenSheet?.(p); }}><Icon name="events" size={14} /> {tr("Open in Event Sheet")}</button>
        {/if}
        {#if selectedNode.span}
          <button class="btn" onclick={() => selectedNode?.span && onRevealSource(selectedNode.span)}><Icon name="code" size={14} /> {tr("Show in code")}</button>
        {/if}
      {:else}
        <span class="dg-legend" aria-label={tr("Legend")}>
          {#if full?.kind === "map"}
          <span>{tr("Each box is a screen. The words on an arrow say what takes the operator to the next one.")}</span>
          {:else if layout?.official}
          <span><i class="sw sw-official sw-diamond"></i>{tr("Question: Yes goes down, No goes right")}</span>
          <span><i class="sw sw-official"></i>{tr("Step")}</span>
          <span><i class="sw sw-official sw-terminal"></i>{tr("Start / End")}</span>
          {:else}
          <span><i class="sw shape-event"></i>{tr("Trigger")}</span>
          <span><i class="sw shape-action"></i>{tr("Action")}</span>
          <span><i class="sw shape-decision"></i>{tr("Decision")}</span>
          <span><i class="sw shape-call"></i>{tr("API call")}</span>
          <span><i class="sw shape-goto"></i>{tr("Go to screen")}</span>
          {/if}
          <span class="muted">{tr("Click a box to select it; double-click opens its row in the Event Sheet, or its code. Ctrl + scroll zooms.")}</span>
        </span>
      {/if}
    </footer>
  </div>
</section>
