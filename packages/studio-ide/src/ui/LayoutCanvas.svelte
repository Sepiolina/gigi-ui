<script lang="ts">
  import { tr } from "../i18n/index.js";
  import { onDestroy, tick, untrack } from "svelte";
  import { FakeHost } from "@gembarq/host-bridge";
  import { pictureUrl } from "@gembarq/mock-sim";
  import type { IrApp } from "@gembarq/ir-types";
  import type { EditCommand, NodeRef, Span, StationView, ViewModel, WidgetSpec, WidgetView } from "@gembarq/ir-types/edit";
  import { GembarqRuntime } from "@gembarq/runtime-core";
  import { GembarqApp } from "@gembarq/runtime-svelte/svelte";
  import type { DocumentStore } from "../document/store.js";
  import {
    ALL_SCREENS,
    BREAKPOINTS,
    DROP_CONTAINERS,
    barSpot,
    designIr,
    dropIndex,
    effectiveSpan,
    isWithin,
    moveIndex,
    flowSteps,
    palette,
    parseSpan,
    setSpan,
    widgetParent,
    zipWidgets,
    type Breakpoint,
    type PaletteItem,
    type Rect,
    stepZoom,
    ZOOM_STEPS,
  } from "../model/canvas.js";
  import { canHideWidget, eachWidget, pieceTitle, widgetInfo } from "../model/catalog.js";
  import { eventOf, firstGrid, isBlank, MAIN_TRIGGER, readyPiece, withSpan } from "../model/starters.js";
  import type { ScreenTemplate } from "../model/templates.js";
  import { fromWire, previewFields } from "../model/state-preview.js";
  import { searchOf } from "../model/languages.js";
  import { setThemeCommand, themeOf } from "../model/looks.js";
  import { byKeyboard, openMenu, type MenuEntry, type OpenMenu } from "./context-menu.js";
  import PopButton from "./PopButton.svelte";
  import OwnLook from "./OwnLook.svelte";
  import { usedColors } from "../model/own-look.js";
  import ThemeGrid from "./ThemeGrid.svelte";
  import BlankScreen from "./BlankScreen.svelte";
  import ScreenSizeMenu from "./ScreenSizeMenu.svelte";
  import AllScreens from "./AllScreens.svelte";
  import { gridColumns } from "../model/fit.js";
  import { screenScale } from "@gembarq/runtime-svelte";
  import { heightLimits, screenGroup, setHeight, TALL_PIECES } from "../model/size-setup.js";
  import { setProps, type PropChange } from "../model/set-props.js";
  import QuickBar from "./QuickBar.svelte";
  import ProblemDot from "./ProblemDot.svelte";
  import { getProblemsCtx } from "./problems-ctx.js";
  import type { PaletteHandlers } from "./WidgetPalette.svelte";
  import StatePreview from "./StatePreview.svelte";
  import Icon from "./Icon.svelte";
  import { glideFrom, MOVE_MS, placesOf, still, type Places } from "./motion.js";

  interface Props {
    store: DocumentStore;
    view: ViewModel;
    /** Version of `view` (the last snapshot that parsed). */
    viewVersion: number;
    /** Station to show. */
    station: string;
    selected: string | null;
    readOnly: boolean;
    sourceFile: string;
    /** Reads a file of the app, so its pictures show here too (A-56). */
    asset?: ((path: string) => Promise<Uint8Array | null>) | undefined;
    run: (cmd: EditCommand) => Promise<string | null>;
    /** `quiet`: only marks it. The Inspector stays shut, so the canvas keeps its size (A-67). */
    onSelect: (path: string, quiet?: boolean) => void;
    onStation: (name: string) => void;
    /** Opens the screen templates (A-33). */
    onAddScreen?: () => void;
    /** Fills the blank screen with a ready-made one (A-53). */
    onFill?: ((t: ScreenTemplate) => void) | undefined;
    /** Shows the event of a piece, adding it first if there is none (A-53). */
    onEvent?: ((w: WidgetView) => void) | undefined;
    /** Puts a copy of a piece after it (A-67). */
    /** Opens the translations of a text (A-68). */
    onTranslate?: ((find: string) => void) | undefined;
    onCopy?: ((w: WidgetView) => void) | undefined;
    /** Shows a right-click menu (A-67); without it the browser's own opens. */
    onMenu?: ((m: OpenMenu) => void) | undefined;
    /** Shows a place in the code. */
    onReveal?: ((span: Span) => void) | undefined;
    /** The widget list is showing in the left column (A-39). */
    paletteOpen?: boolean;
    /** The toolbar's Widgets button. */
    onTogglePalette?: () => void;
    /** Set while the canvas is shown, so the widget list can add and drag widgets (A-39). */
    inserter?: PaletteHandlers | null;
  }

  let {
    store,
    view,
    viewVersion,
    station,
    selected,
    readOnly,
    sourceFile,
    asset,
    run,
    onSelect,
    onStation,
    onAddScreen,
    onFill,
    onEvent,
    onTranslate,
    onCopy,
    onMenu,
    onReveal,
    paletteOpen = false,
    onTogglePalette,
    inserter = $bindable(null),
  }: Props = $props();

  // ---- IR from the worker ---------------------------------------------------------------

  let ir = $state.raw<IrApp | null>(null);
  let irVersion = $state(-1);
  let buildErrors = $state(0);
  let buildTimer: ReturnType<typeof setTimeout> | null = null;

  async function rebuild(): Promise<void> {
    await store.settled();
    const v = store.snapshot.version;
    if (!store.snapshot.parseOk) return;
    const raw = await store.client.build(store.uri, sourceFile);
    if (!raw || store.snapshot.version !== v) return;
    const payload = JSON.parse(raw) as { ok: boolean; ir?: IrApp | null; diagnostics?: { severity: string }[] };
    if (payload.ok && payload.ir) {
      ir = payload.ir;
      irVersion = v;
      buildErrors = 0;
    } else {
      buildErrors = payload.diagnostics?.filter((d) => d.severity === "error").length ?? 1;
    }
  }

  $effect(() => {
    void viewVersion;
    if (buildTimer) clearTimeout(buildTimer);
    buildTimer = setTimeout(() => void rebuild(), 60);
  });

  onDestroy(() => {
    if (buildTimer) clearTimeout(buildTimer);
    clearTimeout(glideEnd);
    runtime?.dispose();
  });

  /** The canvas edits only while it shows the current text (the IR matches the view). */
  const live = $derived(ir !== null && irVersion === viewVersion && !readOnly);

  const stationView = $derived<StationView | null>(view.stations.find((s) => s.name === station) ?? null);
  const idMap = $derived.by(() => {
    const st = ir?.stations.find((s) => s.name === station);
    return st && stationView && irVersion === viewVersion ? zipWidgets(st.layout, stationView.widgets) : new Map<number, WidgetView>();
  });
  const byPath = $derived(new Map([...idMap].map(([id, w]) => [w.node.path, { id, w }])));

  // ---- design runtime + state preview ----------------------------------------------------

  /** Nothing runs on the canvas, but the app's pictures show as they are (A-56). */
  function designHost(read: typeof asset): FakeHost {
    const h = new FakeHost();
    h.assetUrl = async (path) => {
      const bytes = await read?.(path);
      return bytes ? pictureUrl(path, bytes) : null;
    };
    return h;
  }

  let runtime = $state.raw<GembarqRuntime | null>(null);
  let rev = $state(0);
  let previewOn = $state(false);
  /** Author-set state per station (wire JSON by `local.x` / `global.y`). */
  let overrides = $state.raw(new Map<string, Map<string, unknown>>());
  const stationOverrides = $derived(overrides.get(station) ?? new Map<string, unknown>());

  $effect(() => {
    const app = ir ? designIr(ir, station) : null;
    const ovr = previewOn ? stationOverrides : new Map<string, unknown>();
    if (!app) {
      runtime = null;
      return;
    }
    const rt = new GembarqRuntime({ ir: app, host: designHost(untrack(() => asset)) });
    rt.start();
    const fields = new Map(previewFields(app, station).map((f) => [f.key, f]));
    for (const [key, wire] of ovr) {
      const f = fields.get(key);
      const val = f && fromWire(wire, f, app);
      if (f && val?.ok) rt.writeTwoWayBind(f.place, val.value);
    }
    const off = rt.onFlush(() => (rev += 1));
    untrack(() => glideToNew(station));
    runtime = rt;
    untrack(() => (rev += 1));
    return () => {
      off();
      rt.dispose();
    };
  });

  /** The app on the canvas is drawn anew after each edit; what moved glides to its new place (A-63). */
  let drawnStation: string | null = null;
  let gliding = $state(false);
  let glideEnd: ReturnType<typeof setTimeout> | undefined;

  function widgetPlaces(): Places {
    const all = frameEl?.querySelectorAll<HTMLElement>("[data-widget-id]") ?? [];
    return placesOf(all, (el) => el.dataset["widgetName"] || (el.className.split(" ").find((c) => c.startsWith("gembarq-")) ?? ""));
  }

  function glideToNew(next: string): void {
    if (drawnStation !== next || still()) {
      drawnStation = next;
      return;
    }
    const before = widgetPlaces();
    void tick().then(() => {
      if (!frameEl) return;
      const now = widgetPlaces();
      measure();
      settle();
      glideFrom(before, now, scale);
    });
  }

  /** The marks on the canvas glide along, and are measured again once everything stands still. */
  function settle(): void {
    if (still()) return;
    clearTimeout(glideEnd);
    gliding = true;
    glideEnd = setTimeout(() => {
      gliding = false;
      measure();
    }, MOVE_MS + 30);
  }

  function setOverride(key: string, wire: unknown | undefined): void {
    const next = new Map(overrides);
    const m = new Map(next.get(station) ?? []);
    if (wire === undefined) m.delete(key);
    else m.set(key, wire);
    next.set(station, m);
    overrides = next;
  }

  // ---- stage geometry ---------------------------------------------------------------------

  let bp = $state<Breakpoint>(BREAKPOINTS[1]!);
  /** Every screen size at once, in place of the one to edit (A-58). */
  let allScreens = $state(false);

  function pickScreen(b: Breakpoint): void {
    bp = b;
    allScreens = false;
  }
  let paneWidth = $state(0);
  /** Too narrow for a button per screen size: they are all in the menu then (0 is not measured yet). */
  const narrow = $derived(paneWidth > 0 && paneWidth < 640);
  let stageWidth = $state(800);
  let stageEl = $state<HTMLElement | undefined>(undefined);
  let contentEl = $state<HTMLElement | undefined>(undefined);
  let frameEl = $state<HTMLElement | undefined>(undefined);
  /** Fit-to-width scale, or a fixed zoom the author picked (A-32). */
  const fitScale = $derived(Math.min(1, Math.max(0.2, (stageWidth - 48) / bp.width)));
  let zoom = $state<"fit" | number>("fit");
  const scale = $derived(zoom === "fit" ? fitScale : zoom);

  /** The app draws its sizes this much larger or smaller on this screen (A-58). */
  /** How tall the app draws itself; a screen with more on it than fits is shown whole (A-60). */
  let appHeight = $state(0);
  const frameHeight = $derived(Math.max(bp.height, appHeight));
  const drawn = $derived(screenScale(bp.width, bp.height));

  function zoomBy(dir: 1 | -1): void {
    zoom = stepZoom(scale, dir);
  }

  // Ctrl/Cmd + mouse wheel zooms the stage (a non-passive listener, so the page does not zoom).
  $effect(() => {
    const el = stageEl;
    if (!el) return;
    const onWheel = (e: WheelEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || e.deltaY === 0) return;
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? 1 : -1);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  });

  // ---- panning (A-45) ------------------------------------------------------------------------
  // Move around the stage like a drawing: drag its empty background, drag anywhere with the pan
  // tool on or Space held, or drag with the middle mouse button. Panning scrolls the stage.

  /** The pan tool (the hand button) is on. */
  let panTool = $state(false);
  let spaceDown = $state(false);
  let panning = $state(false);
  let overStage = false;

  function startPan(e: PointerEvent): void {
    const el = stageEl;
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    const sx = e.clientX;
    const sy = e.clientY;
    const left = el.scrollLeft;
    const top = el.scrollTop;
    panning = true;
    const move = (m: PointerEvent): void => {
      el.scrollLeft = left - (m.clientX - sx);
      el.scrollTop = top - (m.clientY - sy);
    };
    const up = (): void => {
      panning = false;
      window.removeEventListener("pointermove", move);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
  }

  function onStagePointerDown(e: PointerEvent): void {
    const background = e.target === stageEl || e.target === contentEl;
    if (e.button === 1 || (e.button === 0 && (panTool || spaceDown || background))) startPan(e);
  }

  // Space held while the pointer is over the stage pans, as in drawing tools.
  $effect(() => {
    const editable = (t: EventTarget | null): boolean =>
      t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));
    const down = (e: KeyboardEvent): void => {
      if (e.code !== "Space" || !overStage || editable(e.target)) return;
      e.preventDefault();
      spaceDown = true;
    };
    const up = (e: KeyboardEvent): void => {
      if (e.code === "Space") spaceDown = false;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  });

  type Box = { left: number; top: number; width: number; height: number };
  let selBox = $state<Box | null>(null);
  /** The size panel is open (A-56): several choices are made in a row there. */
  let setupOpen = $state(false);

  function rel(r: Rect | DOMRect): Box {
    const c = contentEl!.getBoundingClientRect();
    return { left: r.left - c.left, top: r.top - c.top, width: r.right - r.left, height: r.bottom - r.top };
  }

  function elFor(id: number): HTMLElement | null {
    return frameEl?.querySelector<HTMLElement>(`[data-widget-id="${id}"]`) ?? null;
  }

  /** The drawing of a piece, also in the moment after an edit when the canvas still shows the app from before it. */
  function drawnEl(path: string): HTMLElement | null {
    const id = byPath.get(path)?.id;
    if (id !== undefined) return elFor(id);
    return marked === path && markedEl?.isConnected ? markedEl : null;
  }

  const selectedWidget = $derived(selected ? (byPath.get(selected) ?? null) : null);
  /** An edit was made and the app for it is on its way: the marks stay as they are meanwhile (A-63). */
  const settling = $derived(!live && !readOnly && ir !== null && buildErrors === 0);
  const steady = $derived(live || settling);
  /** The piece the marks and the quick bar are for, also through that moment, so nothing blinks. */
  const barWidget = $derived(selectedWidget?.w ?? (steady && stationView ? (eachWidget(stationView.widgets).find((w) => w.node.path === selected) ?? null) : null));
  const selectedParent = $derived(barWidget && stationView ? widgetParent(stationView, barWidget.node.path) : null);
  const inGrid = $derived(selectedParent?.parent?.kind === "Grid");
  const gridCols = $derived(gridColumns(selectedParent?.parent));
  const spanSrc = $derived(barWidget?.props.find((p) => p.name === "span")?.exprSrc ?? null);
  /** The width asked for last, shown at once: quick presses count on from it, not from the app that is still being drawn. */
  let askedSpan = $state<{ readonly path: string; readonly src: string } | null>(null);
  const span = $derived(parseSpan(askedSpan && askedSpan.path === barWidget?.node.path ? askedSpan.src : spanSrc));

  // Numbered badges on every InputFlow step, so the fill-in order is visible while designing.
  type StepBadge = { key: string; label: string; title: string; flowIndex: number; left: number; top: number };
  let stepBadges = $state<StepBadge[]>([]);
  const flows = $derived(flowSteps(stationView));

  function measureSteps(): void {
    const out: StepBadge[] = [];
    flows.forEach((f, flowIndex) => {
      f.steps.forEach((name, i) => {
        const el = frameEl?.querySelector<HTMLElement>(`[data-widget-name="${name}"]`);
        if (!el) return;
        const box = rel(el.getBoundingClientRect());
        out.push({
          key: `${f.flow}/${name}`,
          label: String(i + 1),
          title: tr("{1}: step {2} of {3}", f.flow, i + 1, f.steps.length),
          flowIndex,
          left: box.left,
          top: box.top,
        });
      });
    });
    stepBadges = out;
  }

  // Red dots on widgets with problems (A-33). Matched by position and kind against the last
  // IR that built, so a widget whose prop has an error still gets its dot.
  const problems = getProblemsCtx();
  const looseIds = $derived.by(() => {
    const st = ir?.stations.find((s) => s.name === station);
    return st && stationView ? zipWidgets(st.layout, stationView.widgets) : new Map<number, WidgetView>();
  });
  type Dot = { path: string; what: string; left: number; top: number };
  let dots = $state<Dot[]>([]);

  /**
   * A leaf widget's visible content: a Button fills only part of its grid cell, so the dot goes
   * on the button, not on the cell's far corner. Containers use their own box.
   */
  function contentRect(el: HTMLElement, kind: string): DOMRect | Rect {
    const kids = DROP_CONTAINERS.has(kind) ? [] : [...el.children].map((c) => c.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
    if (kids.length === 0) return el.getBoundingClientRect();
    return {
      left: Math.min(...kids.map((r) => r.left)),
      top: Math.min(...kids.map((r) => r.top)),
      right: Math.max(...kids.map((r) => r.right)),
      bottom: Math.max(...kids.map((r) => r.bottom)),
    };
  }

  /** What the quick bar must not cover: every other widget the author can click. */
  let otherBoxes = $state.raw<Rect[]>([]);
  let barSize = $state({ width: 360, height: 38 });
  let barWas = { left: 0, top: 0 };
  const barAt = $derived.by(() => {
    if (!selBox) return { left: 0, top: 0 };
    // Each choice changes the piece's size; the panel under the pointer stays where it is.
    if (setupOpen) return barWas;
    const picked = { left: selBox.left, top: selBox.top, right: selBox.left + selBox.width, bottom: selBox.top + selBox.height };
    return (barWas = barSpot(picked, otherBoxes, { width: barSize.width || 360, height: barSize.height || 38 }, { width: bp.width * scale, height: frameHeight * scale }));
  });

  function measureOthers(picked: WidgetView): void {
    const out: Rect[] = [];
    for (const [id, w] of looseIds) {
      if (w.node.path === picked.node.path || DROP_CONTAINERS.has(w.kind)) continue;
      const el = elFor(id);
      if (!el) continue;
      const b = rel(contentRect(el, w.kind));
      out.push({ left: b.left, top: b.top, right: b.left + b.width, bottom: b.top + b.height });
    }
    otherBoxes = out;
  }

  function measureDots(): void {
    const placed = problems?.placed.byPath;
    const out: Dot[] = [];
    if (placed && placed.size > 0) {
      for (const [id, w] of looseIds) {
        if (!placed.has(w.node.path)) continue;
        const el = elFor(id);
        if (!el) continue;
        const box = rel(contentRect(el, w.kind));
        out.push({ path: w.node.path, what: pieceTitle(w), left: box.left + box.width, top: box.top });
      }
    }
    dots = out;
  }

  function measure(): void {
    // On the way to its new place, nothing stands where it will.
    if (gliding || !contentEl?.isConnected) return;
    if (contentEl) {
      measureSteps();
      measureDots();
    }
    if (!selectedWidget && barWidget && selBox) return;
    if (!contentEl || !selectedWidget) {
      selBox = null;
      marked = null;
      return;
    }
    const el = elFor(selectedWidget.id);
    measureOthers(selectedWidget.w);
    const was = marked;
    marked = selected;
    markedEl = el;
    selBox = el ? rel(el.getBoundingClientRect()) : null;
    if (was !== null && was !== marked && selBox) settle();
    if (el && selected !== revealed) {
      revealed = selected;
      reveal(el);
    }
  }

  /** The piece the box was drawn around last. */
  let marked: string | null = null;
  let markedEl: HTMLElement | null = null;
  /** The piece the canvas was scrolled to last. */
  let revealed: string | null = null;

  /** Scrolls a piece picked in the outline, or added further down, into view. */
  function reveal(el: HTMLElement): void {
    if (!stageEl) return;
    const stage = stageEl.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    const seen = Math.min(box.bottom, stage.bottom) - Math.max(box.top, stage.top);
    if (stage.height === 0 || seen >= Math.min(box.height, 80)) return;
    stageEl.scrollBy({ top: box.top - stage.top - Math.max(24, (stage.height - box.height) / 2) });
  }

  $effect(() => {
    void [rev, scale, bp, appHeight, allScreens, selectedWidget, runtime, flows, problems?.placed, looseIds];
    void tick().then(() => requestAnimationFrame(measure));
  });

  /** The picked piece is no longer on this screen (an undo took it away): its frame goes with it. */
  const gone = $derived(!eachWidget(stationView?.widgets ?? []).some((w) => w.node.path === selected));
  $effect(() => {
    if (!gone) return;
    selBox = null;
    marked = null;
  });

  // ---- pointer interactions ----------------------------------------------------------------

  type Pending =
    | { kind: "move"; w: WidgetView; x: number; y: number }
    | { kind: "insert"; item: PaletteItem; x: number; y: number }
    | { kind: "resize"; w: WidgetView }
    | { kind: "height"; w: WidgetView };
  let pending: Pending | null = null;
  let dragging = $state<"move" | "insert" | "resize" | "height" | null>(null);
  type Target = { parent: NodeRef; parentPath: string; index: number; indicator: Box; empty: boolean };
  let target = $state.raw<Target | null>(null);
  let resizeSpan = $state<number | null>(null);
  let resizeHeight = $state<number | null>(null);
  let notice = $state<string | null>(null);

  function rootTarget(): { el: HTMLElement; ref: NodeRef } | null {
    const main = frameEl?.querySelector<HTMLElement>(".gembarq-root > main") ?? frameEl?.querySelector<HTMLElement>(".gembarq-root");
    if (!main || !stationView) return null;
    return { el: main, ref: stationView.layout ?? stationView.node };
  }

  function childWidgetEls(container: HTMLElement, isRoot: boolean): HTMLElement[] {
    return [...container.querySelectorAll<HTMLElement>("[data-widget-id]")].filter((el) => {
      const up = el.parentElement?.closest<HTMLElement>("[data-widget-id]") ?? null;
      return isRoot ? up === null || !container.contains(up) : up === container;
    });
  }

  function hitTest(x: number, y: number, moving: WidgetView | null): Target | null {
    if (!frameEl) return null;
    const fr = frameEl.getBoundingClientRect();
    if (x < fr.left || x > fr.right || y < fr.top || y > fr.bottom) return null;
    let el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-widget-id]") ?? null;
    let container: { el: HTMLElement; w: WidgetView } | null = null;
    while (el && frameEl.contains(el)) {
      const w = idMap.get(Number(el.dataset["widgetId"]));
      if (w && DROP_CONTAINERS.has(w.kind) && !(moving && isWithin(w.node.path, moving.node.path))) {
        container = { el, w };
        break;
      }
      el = el.parentElement?.closest<HTMLElement>("[data-widget-id]") ?? null;
    }
    const root = rootTarget();
    if (!container && !root) return null;
    const box = container ? container.el : root!.el;
    const kids = childWidgetEls(box, !container);
    const rects = kids.map((k) => k.getBoundingClientRect());
    let layout: "grid" | "row" | "column" = "column";
    if (container?.w.kind === "Grid") layout = "grid";
    else if (container?.w.kind === "Flex") {
      const inner = container.el.querySelector<HTMLElement>(".gembarq-flex");
      layout = inner && getComputedStyle(inner).flexDirection.startsWith("row") ? "row" : "column";
    }
    const index = dropIndex(rects, x, y, layout);
    let indicator: Box;
    const vertical = layout !== "column";
    if (!rects.length) {
      indicator = rel(box.getBoundingClientRect());
    } else if (index < rects.length) {
      const r = rel(rects[index]!);
      indicator = vertical ? { left: r.left - 3, top: r.top, width: 4, height: r.height } : { left: r.left, top: r.top - 3, width: r.width, height: 4 };
    } else {
      const r = rel(rects.at(-1)!);
      indicator = vertical ? { left: r.left + r.width - 1, top: r.top, width: 4, height: r.height } : { left: r.left, top: r.top + r.height - 1, width: r.width, height: 4 };
    }
    const parent = container ? container.w.node : root!.ref;
    return { parent, parentPath: parent.path, index, indicator, empty: rects.length === 0 };
  }

  function onFramePointerDown(e: PointerEvent): void {
    if (e.button !== 0) return;
    e.preventDefault();
    stageEl?.focus();
    const el = (e.target as Element).closest<HTMLElement>("[data-widget-id]");
    const w = el ? idMap.get(Number(el.dataset["widgetId"])) : undefined;
    if (!w) return;
    onSelect(w.node.path);
    if (live) pending = { kind: "move", w, x: e.clientX, y: e.clientY };
    listen();
  }

  function onPalettePointerDown(e: PointerEvent, item: PaletteItem): void {
    if (e.button !== 0 || !live) return;
    e.preventDefault();
    pending = { kind: "insert", item, x: e.clientX, y: e.clientY };
    listen();
  }

  /**
   * Click (or Enter) on a palette item: no drag needed. It goes into the selected container,
   * after the selected widget, or at the end of the station.
   */
  async function addItem(item: PaletteItem): Promise<void> {
    if (!live || !stationView) return;
    const root = stationView.layout ?? stationView.node;
    let parent: NodeRef = root;
    let index = stationView.widgets.length;
    const w = selectedWidget?.w;
    const only = stationView.widgets.length === 1 ? stationView.widgets[0]! : null;
    if (!w && only && DROP_CONTAINERS.has(only.kind)) {
      // Nothing picked: below the last piece, not under the box that holds them all.
      parent = only.node;
      index = only.children.length;
    } else if (w && DROP_CONTAINERS.has(w.kind)) {
      parent = w.node;
      index = w.children.length;
    } else if (w) {
      const at = widgetParent(stationView, w.node.path);
      if (at) {
        parent = at.parent?.node ?? root;
        index = at.index + 1;
      }
    }
    await insert(item.spec, parent, index);
  }

  /** Adds a piece with a name and a value to keep, as one step to undo (A-53). */
  async function insert(spec: WidgetSpec, parent: NodeRef, index: number): Promise<void> {
    const s = stationView;
    if (!s) return;
    if (spec.kind === "Popup") {
      // It stands in front of the screen, so no box of the screen holds it.
      parent = s.layout ?? s.node;
      index = s.widgets.length;
    }
    const ready = readyPiece(spec, view, s);
    const field = ready.field;
    const widget = eachWidget(s.widgets).find((x) => x.node.path === parent.path)?.kind === "Grid" ? withSpan(ready.widget) : ready.widget;
    const first = s.widgets.length === 0 && !DROP_CONTAINERS.has(widget.kind);
    notice = await store.asOneStep(tr("Add {1}", widgetInfo(spec.kind).label.toLowerCase()), async () => {
      const err = await run({ kind: "insert_widget", parent, index, widget: first ? firstGrid(widget) : widget });
      const kept = err ?? (field ? await run({ kind: "upsert_state_field", scope: { station: s.name }, field }) : null);
      return kept ?? (ready.behavior ? await run({ kind: "upsert_behavior", scope: { station: s.name }, behavior: ready.behavior }) : null);
    });
    if (notice) return;
    const now = store.snapshot.view.stations.find((x) => x.name === s.name);
    const added = first ? now?.widgets[0]?.children[0] : widget.id ? eachWidget(now?.widgets ?? []).find((x) => x.id === widget.id) : undefined;
    if (added) onSelect(added.node.path);
  }

  /** A piece picked on the blank screen. */
  function addPiece(kind: string): void {
    const item = palette().find((p) => p.kind === kind);
    if (item) void addItem(item);
  }

  // The widget list in the left column adds and drags through these (A-39).
  $effect(() => {
    const isLive = live;
    inserter = { live: isLive, add: (item) => void addItem(item), start: onPalettePointerDown };
  });
  onDestroy(() => (inserter = null));

  /** The grid a piece is drawn in, and how many columns it has right now. */
  function gridOf(el: HTMLElement | null): { grid: HTMLElement; cols: number } | null {
    const grid = el?.parentElement?.closest<HTMLElement>(".gembarq-grid");
    return grid ? { grid, cols: getComputedStyle(grid).gridTemplateColumns.split(" ").filter(Boolean).length || 12 } : null;
  }

  // The handles stay in place while an edit is on its way to the canvas (A-63), so they work then too.
  // Where the piece stands is read on every move, because the canvas may draw it anew during the drag.
  function onResizePointerDown(e: PointerEvent): void {
    if (e.button !== 0 || !steady || !barWidget || !gridOf(drawnEl(barWidget.node.path))) return;
    e.preventDefault();
    e.stopPropagation();
    pending = { kind: "resize", w: barWidget };
    dragging = "resize";
    listen();
  }

  /** Drags the lower edge of a piece with a height of its own (A-56). */
  function onHeightPointerDown(e: PointerEvent): void {
    if (e.button !== 0 || !steady || !barWidget || !drawnEl(barWidget.node.path)) return;
    e.preventDefault();
    e.stopPropagation();
    pending = { kind: "height", w: barWidget };
    dragging = "height";
    listen();
  }

  function onHeightKey(e: KeyboardEvent): void {
    const step = e.key === "ArrowDown" ? 20 : e.key === "ArrowUp" ? -20 : 0;
    const w = barWidget;
    if (!step || !steady || !w) return;
    e.preventDefault();
    e.stopPropagation();
    // Counts on from the height asked for last, or the one that is set: the drawing may be a moment behind.
    const set = Number(w.props.find((p) => p.name === "height")?.exprSrc ?? NaN);
    const from = askedHeight?.path === w.node.path ? askedHeight.px : Number.isFinite(set) ? set : (drawnEl(w.node.path)?.offsetHeight ?? NaN) / drawn;
    if (!Number.isFinite(from)) return;
    const { min, max } = heightLimits(w.kind);
    const asked = { path: w.node.path, px: Math.min(max, Math.max(min, Math.round(from + step))) };
    askedHeight = asked;
    void ask(`height ${asked.path}`, asked.path, (now) => setHeight(now, asked.px), tr("Change the height")).then(() => {
      if (askedHeight === asked) askedHeight = null;
    });
  }
  /** The height asked for last with the arrow keys, until it is in the app. */
  let askedHeight: { readonly path: string; readonly px: number } | null = null;

  type Wish = { readonly path: string; readonly changes: (w: WidgetView) => readonly PropChange[]; readonly title: string };
  const wishes = new Map<string, Wish>();
  let granting: Promise<void> | null = null;

  /**
   * Makes a change that is asked for again and again, such as by quick presses. One is made at a
   * time, on the newest version of the piece; of those that wait, only the last one counts.
   */
  function ask(key: string, path: string, changes: Wish["changes"], title: string): Promise<void> {
    wishes.set(key, { path, changes, title });
    granting ??= grant();
    return granting;
  }

  async function grant(): Promise<void> {
    try {
      for (let next = wishes.entries().next(); !next.done; next = wishes.entries().next()) {
        const [key, wish] = next.value;
        wishes.delete(key);
        await store.settled();
        const w = store.snapshot.view.stations.flatMap((x) => [...eachWidget(x.widgets)]).find((x) => x.node.path === wish.path);
        if (w) await change(w, wish.changes(w), wish.title);
        await store.settled();
      }
    } finally {
      granting = null;
    }
  }

  async function change(w: WidgetView, changes: readonly PropChange[], title: string): Promise<void> {
    if (changes.length > 0) notice = await setProps(store, run, w.node, changes, title);
  }

  function listen(): void {
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp, { once: true });
  }

  function onMove(e: PointerEvent): void {
    const p = pending;
    if (!p) return;
    if (p.kind === "resize") {
      const el = drawnEl(p.w.node.path);
      const at = gridOf(el);
      if (!el || !at) return;
      const cs = getComputedStyle(at.grid);
      const r = at.grid.getBoundingClientRect();
      const pad = (parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight)) * scale;
      const gap = (parseFloat(cs.columnGap) || 0) * scale;
      const colW = (r.width - pad - gap * (at.cols - 1)) / at.cols;
      resizeSpan = Math.max(1, Math.min(at.cols, Math.round((e.clientX - el.getBoundingClientRect().left + gap) / (colW + gap))));
      return;
    }
    if (p.kind === "height") {
      const el = drawnEl(p.w.node.path);
      if (!el) return;
      const { min, max } = heightLimits(p.w.kind);
      resizeHeight = Math.min(max, Math.max(min, Math.round((e.clientY - el.getBoundingClientRect().top) / scale / drawn / 10) * 10));
      return;
    }
    if (!dragging && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 5) return;
    dragging = p.kind;
    target = hitTest(e.clientX, e.clientY, p.kind === "move" ? p.w : null);
  }

  async function onUp(): Promise<void> {
    window.removeEventListener("pointermove", onMove);
    const p = pending;
    const t = target;
    const kind = dragging;
    const cols = resizeSpan;
    const tall = resizeHeight;
    pending = null;
    dragging = null;
    target = null;
    resizeSpan = null;
    resizeHeight = null;
    if (p?.kind === "insert" && !kind) {
      await addItem(p.item);
      return;
    }
    if (!p || !kind) return;
    if (p.kind === "height") {
      if (tall !== null) await change(p.w, setHeight(p.w, tall), tr("Change the height"));
      return;
    }
    let cmd: EditCommand | null = null;
    if (p.kind === "resize" && cols !== null) {
      const cur = parseSpan(p.w.props.find((q) => q.name === "span")?.exprSrc ?? null) ?? {};
      if (effectiveSpan(bp.width, cur) !== cols) cmd = { kind: "set_prop", node: p.w.node, prop: "span", exprSrc: setSpan(cur, bp.width, cols) };
    } else if (p.kind === "insert" && t) {
      await insert(p.item.spec, t.parent, t.index);
      return;
    } else if (p.kind === "move" && t && stationView) {
      const from = widgetParent(stationView, p.w.node.path);
      if (!from) return;
      const fromPath = from.parent?.node.path ?? (stationView.layout ?? stationView.node).path;
      const same = fromPath === t.parentPath || (from.parent === null && (t.parentPath === stationView.node.path || t.parentPath === stationView.layout?.path));
      const index = moveIndex(same, from.index, t.index);
      if (index !== null) cmd = { kind: "move_node", node: p.w.node, newParent: t.parent, index };
    }
    if (cmd) notice = await run(cmd);
  }

  async function stepSpan(delta: number): Promise<void> {
    const w = barWidget;
    if (!w || !span || readOnly) return;
    const cur = effectiveSpan(bp.width, span);
    const next = Math.max(1, Math.min(12, cur + delta));
    if (next === cur) return;
    const asked = { path: w.node.path, src: setSpan(span, bp.width, next) };
    askedSpan = asked;
    await ask(`span ${asked.path}`, asked.path, () => [{ prop: "span", exprSrc: asked.src }], tr("Change the size"));
    if (askedSpan?.path === asked.path && askedSpan.src === asked.src) askedSpan = null;
  }

  function onKeydown(e: KeyboardEvent): void {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && ["=", "+", "-", "0"].includes(e.key)) {
      e.preventDefault();
      if (e.key === "0") zoom = "fit";
      else zoomBy(e.key === "-" ? -1 : 1);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "d" && selectedWidget && live && onCopy) {
      e.preventDefault();
      onCopy(selectedWidget.w);
      return;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && selectedWidget && live) {
      e.preventDefault();
      void run({ kind: "delete_node", node: selectedWidget.w.node }).then((err) => (notice = err));
    }
  }

  // ---- right-click (A-67) --------------------------------------------------------------------

  /** Where a neighbour stands, seen from the piece: pieces run left to right and then down. */
  function sideOf(w: WidgetView, next: WidgetView | undefined, by: -1 | 1): "left" | "right" | "up" | "down" {
    const [a, b] = [w, next].map((x) => (x ? elFor(byPath.get(x.node.path)?.id ?? -1)?.getBoundingClientRect() : undefined));
    const beside = a && b && b.top < a.bottom - 1 && b.bottom > a.top + 1;
    return beside ? (by < 0 ? "left" : "right") : by < 0 ? "up" : "down";
  }

  function pieceMenu(w: WidgetView): MenuEntry[] {
    const s = stationView;
    const at = s ? widgetParent(s, w.node.path) : null;
    if (!s || !at) return [];
    const around = at.parent;
    const siblings = around?.children ?? s.widgets;
    const parent = around?.node ?? s.layout ?? s.node;
    const event = MAIN_TRIGGER[w.kind];
    const text = searchOf(w);
    const visSrc = w.props.find((p) => p.name === "visible")?.exprSrc?.trim() ?? null;
    const canToggleVis = canHideWidget(w.kind) && (visSrc === null || visSrc === "true" || visSrc === "false");
    const hiddenAtStart = visSrc === "false";
    const step = (by: -1 | 1): MenuEntry => {
      const next = siblings[at.index + by];
      const side = sideOf(w, next, by);
      return siblings.length > 1 && { label: tr("Move {1}", side), icon: `arrow-${side}`, disabled: readOnly || !next, run: () => void run({ kind: "move_node", node: w.node, newParent: parent, index: at.index + by }).then((err) => (notice = err)) };
    };
    return [
      event && onEvent && { label: event.label, icon: "events", disabled: readOnly, run: () => onEvent(w) },
      canToggleVis && {
        label: hiddenAtStart ? tr("Show at start") : tr("Hide at start"),
        icon: hiddenAtStart ? "eye" : "eye-off",
        disabled: readOnly,
        run: () => void run({ kind: "set_prop", node: w.node, prop: "visible", exprSrc: hiddenAtStart ? null : "false" }).then((err) => (notice = err)),
      },
      "line",
      onCopy && { label: tr("Make a copy"), icon: "copy", keys: "Ctrl D", disabled: readOnly, run: () => onCopy(w) },
      onTranslate && text !== null && { label: tr("Translate…"), icon: "language", run: () => onTranslate(text) },
      step(-1),
      step(1),
      "line",
      around && { label: tr("Pick the {1} around it", widgetInfo(around.kind).label.toLowerCase()), icon: "layout", run: () => onSelect(around.node.path) },
      onReveal && { label: tr("Show in the code"), icon: "code", run: () => onReveal(w.span) },
      "line",
      { label: tr("Remove it"), icon: "trash", keys: "Del", danger: true, disabled: readOnly, run: () => void run({ kind: "delete_node", node: w.node }).then((err) => (notice = err)) },
    ];
  }

  function onContextMenu(e: MouseEvent): void {
    if (!onMenu) return;
    const from = e.target as Element;
    const el = from.closest<HTMLElement>("[data-widget-id]");
    // The menu key and the bar on the picked piece are for that piece; elsewhere the pointer says which.
    const w = byKeyboard(e) || from.closest(".quick-bar, .sel-box") ? barWidget : el ? idMap.get(Number(el.dataset["widgetId"])) : undefined;
    const box = w ? elFor(byPath.get(w.node.path)?.id ?? -1) : null;
    const m = w
      ? openMenu(e, pieceTitle(w), pieceMenu(w), box ?? stageEl, frameEl?.contains(from))
      : openMenu(e, station, [
          onTogglePalette && !paletteOpen && { label: tr("Add a widget…"), icon: "plus", disabled: readOnly, run: onTogglePalette },
          onAddScreen && { label: tr("Add a screen…"), icon: "station", disabled: readOnly, run: onAddScreen },
          "line",
          { label: tr("Fit the screen to the window"), icon: "fit", keys: "Ctrl 0", disabled: zoom === "fit", run: () => (zoom = "fit") },
          { label: tr("See it on every screen size"), icon: "screens", disabled: !runtime, run: () => (allScreens = true) },
        ], stageEl);
    if (!m) return;
    if (w && w.node.path !== selected) onSelect(w.node.path, true);
    // The keys work on the stage, so it gets the focus back, not the piece.
    onMenu({ ...m, on: stageEl ?? null });
  }

  const appTheme = $derived(themeOf(view.app?.theme));

  function setTheme(id: string): void {
    if (!view.app || id === appTheme.id) return;
    void run(setThemeCommand(view.app, id)).then((err) => (notice = err));
  }
</script>

<section class="layout-canvas" aria-label={tr("Layout Canvas")} data-live={live} bind:clientWidth={paneWidth}>
  <header class="pane-toolbar">
    <button
      class="btn toggle"
      aria-pressed={paletteOpen}
      aria-label={tr("Widgets")}
      title={paletteOpen ? tr("Back to the outline") : tr("Show the widget list in the left column")}
      onclick={() => onTogglePalette?.()}><Icon name="plus" size={15} /><span class="btn-label">{tr("Widgets")}</span></button>
    <span class="tb-divider" aria-hidden="true"></span>
    <label class="field-inline">
      <Icon name="station" size={14} />
      <select aria-label={tr("Station")} value={station} onchange={(e) => onStation(e.currentTarget.value)}>
        {#each view.stations as s (s.name)}<option value={s.name}>{s.name}</option>{/each}
      </select>
    </label>
    {#if onAddScreen}
      <button class="icon-btn add-screen" aria-label={tr("Add a screen…")} title={tr("Add a screen from a template")} aria-haspopup="dialog" disabled={readOnly} onclick={onAddScreen}><Icon name="plus" size={15} /></button>
    {/if}
    {#if !narrow}
    <div class="segmented breakpoints" role="radiogroup" aria-label={tr("Breakpoint")}>
      {#each BREAKPOINTS as b (b.id)}
        <button role="radio" aria-checked={!allScreens && bp.id === b.id} class:active={!allScreens && bp.id === b.id} aria-label={b.label} title={tr("Screen size {1}", b.label)} onclick={() => pickScreen(b)}><span>{b.width}<span class="bp-high">&nbsp;× {b.height}</span></span></button>
      {/each}
    </div>
    {/if}
    <ScreenSizeMenu current={allScreens ? null : bp} onPick={pickScreen} {...narrow ? { screens: ALL_SCREENS, label: tr("Screen size") } : {}} />
    <button class="btn toggle" aria-pressed={allScreens} aria-label={tr("All screens")} title={tr("See the screen on every size at once, and what does not fit")} disabled={!runtime} onclick={() => (allScreens = !allScreens)}><Icon name="screens" size={15} /><span class="all-word">{tr("All")}<span class="bp-high">{tr("screens")}</span></span></button>
    {#if !allScreens}
    <div class="zoom-ctl" role="group" aria-label={tr("Zoom")}>
      <button class="icon-btn small" aria-label={tr("Zoom out")} title={tr("Zoom out (Ctrl+−, or Ctrl+wheel)")} disabled={scale <= ZOOM_STEPS[0]!} onclick={() => zoomBy(-1)}>−</button>
      <button
        class="zoom"
        aria-label={tr("Zoom {1}%", Math.round(scale * 100))}
        title={zoom === "fit" ? tr("Fitted to the width. Click for 100%") : tr("Click to fit the width (Ctrl+0)")}
        onclick={() => (zoom = zoom === "fit" ? 1 : "fit")}
      >{zoom === "fit" ? tr("Fit · ") : ""}{Math.round(scale * 100)}%</button>
      <button class="icon-btn small" aria-label={tr("Zoom in")} title={tr("Zoom in (Ctrl+=, or Ctrl+wheel)")} disabled={scale >= ZOOM_STEPS[ZOOM_STEPS.length - 1]!} onclick={() => zoomBy(1)}>+</button>
    </div>
    <button
      class="icon-btn pan-btn"
      aria-pressed={panTool}
      aria-label={tr("Pan")}
      title={tr("Pan: drag to move around the canvas. Or drag the empty space, hold Space and drag, or drag with the middle mouse button.")}
      onclick={() => (panTool = !panTool)}><Icon name="pan" size={15} /></button>
    {/if}
    <span class="spacer"></span>
    {#if view.app}
      <PopButton label={tr("Look")} title={tr("The look of your app: {1}", tr(appTheme.label))} kind="btn look-btn" panel="look-panel" maxHeight={780} disabled={readOnly}>
        {#snippet button()}<span class="look-dots" aria-hidden="true"><i style:background={appTheme.colors["bg"]}></i><i style:background={view.app?.color ?? appTheme.colors["primary"]}></i></span><span class="btn-label">{tr("Look")}</span>{/snippet}
        <h3 class="pop-h">{tr("The look of your app")}</h3>
        <OwnLook {view} disabled={readOnly} onSet={(cmd) => void run(cmd).then((err) => (notice = err))} />
        <ThemeGrid current={appTheme.id} disabled={readOnly} onPick={setTheme} />
      </PopButton>
    {/if}
    <button class="btn toggle" aria-pressed={previewOn} aria-label={tr("State preview")} onclick={() => (previewOn = !previewOn)} title={tr("State preview: try values for the station's state on the canvas")}><Icon name="state" size={15} /><span class="btn-label">{tr("State preview")}</span></button>
  </header>

  {#if !readOnly && ir && irVersion !== viewVersion && buildErrors > 0}
    <p class="canvas-note"><Icon name="warning" size={14} /> {buildErrors === 1 ? tr("Showing the last version that compiled. Fix 1 error in Problems to edit the layout.") : tr("Showing the last version that compiled. Fix {1} errors in Problems to edit the layout.", buildErrors)}</p>
  {/if}
  {#if notice}<p class="notice error" role="alert">{notice} <button class="link" aria-label={tr("Dismiss")} onclick={() => (notice = null)}>×</button></p>{/if}

  <div class="canvas-body">
    {#if allScreens && runtime && stationView}
      <AllScreens
        {runtime}
        {rev}
        station={stationView}
        widgets={looseIds}
        readOnly={!live}
        onPick={pickScreen}
        onSelect={(b, w) => (pickScreen(b), onSelect(w.node.path))}
        onFix={(fix) => void change(fix.widget, fix.changes, tr("Make it fit"))}
      />
    {/if}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div
      class="stage"
      hidden={allScreens}
      class:zoomed={zoom !== "fit"}
      class:can-pan={panTool || spaceDown}
      class:panning
      bind:this={stageEl}
      bind:clientWidth={stageWidth}
      tabindex="-1"
      role="application"
      aria-label={tr("Canvas")}
      onkeydown={onKeydown}
      onpointerdowncapture={onStagePointerDown}
      oncontextmenu={onContextMenu}
      onpointerenter={() => (overStage = true)}
      onpointerleave={() => (overStage = false)}
    >
      <div class="stage-content" class:gliding bind:this={contentEl} style:--room="{Math.max(200, stageWidth - 48)}px" style:width="{bp.width * scale}px" style:height="{frameHeight * scale}px">
        <div
          class="frame"
          bind:this={frameEl}
          style:width="{bp.width}px"
          style:height="{frameHeight}px"
          style:transform="scale({scale})"
          data-breakpoint={bp.id}
          onpointerdowncapture={onFramePointerDown}
          role="presentation"
        >
          {#if runtime}
            <!-- The window keeps the size of the screen, so heights that follow it are as on the PC. -->
            <div class="frame-window" style:height="{bp.height}px" data-gembarq-window>
              <div class="frame-app" bind:offsetHeight={appHeight}>
                {#key runtime}
                  <GembarqApp {runtime} designMode={true} />
                {/key}
              </div>
            </div>
          {:else if !ir}
            <p class="canvas-empty muted">{tr("Building…")}</p>
          {/if}
        </div>
        {#if frameHeight > bp.height + 1}
          <div class="screen-end" style:top="{bp.height * scale}px"><span>{tr("The {1} × {2} screen ends here", bp.width, bp.height)}</span></div>
        {/if}
        {#if !dragging}
          {#each stepBadges as b (b.key)}
            <span class="step-badge" data-flow-index={b.flowIndex % 3} style:left="{b.left}px" style:top="{b.top}px" title={b.title} aria-label={b.title}>{b.label}</span>
          {/each}
        {/if}
        {#if !dragging}
          {#each dots as d (d.path)}
            <span class="canvas-dot" style:left="{d.left}px" style:top="{d.top}px"><ProblemDot path={d.path} what={d.what} /></span>
          {/each}
        {/if}
        {#if selBox && !dragging}
          <div class="sel-box" style:left="{selBox.left}px" style:top="{selBox.top}px" style:width="{selBox.width}px" style:height="{selBox.height}px">
            <span class="sel-label">{barWidget ? pieceTitle(barWidget) : ""}</span>
            {#if inGrid && steady}
              <span class="resize-handle" role="slider" aria-label={tr("Resize span")} aria-valuenow={span ? effectiveSpan(bp.width, span) : 12} aria-valuemin={1} aria-valuemax={12} tabindex="-1" onpointerdown={onResizePointerDown}></span>
            {/if}
            {#if barWidget && TALL_PIECES.has(barWidget.kind)}
              <span class="resize-handle tall" role="slider" aria-label={tr("Height")} title={tr("Drag to make it taller or shorter")} aria-orientation="vertical" aria-valuenow={Math.round(selBox.height / scale / drawn)} aria-valuemin={heightLimits(barWidget.kind).min} aria-valuemax={heightLimits(barWidget.kind).max} tabindex="0" onpointerdown={onHeightPointerDown} onkeydown={onHeightKey}></span>
            {/if}
          </div>
        {/if}
        {#if selBox && barWidget && (steady || setupOpen) && !dragging && !panTool && !spaceDown}
          {@const w = barWidget}
          {#key w.node.path}
          <QuickBar
            widget={w}
            hasEvent={stationView !== null && eventOf(stationView, w) !== null}
            left={barAt.left}
            top={barAt.top}
            bind:setupOpen
            bind:width={barSize.width}
            bind:height={barSize.height}
            onWords={(prop, exprSrc) => void run({ kind: "set_prop", node: w.node, prop, exprSrc }).then((err) => (notice = err))}
            scheme={appTheme.scheme}
            colors={usedColors(view)}
            onLook={(changes, title) => void change(w, changes, title)}
            onEvent={() => onEvent?.(w)}
            onProps={(changes) => void change(w, changes, tr("Change the size"))}
            cols={gridCols}
            shown={screenGroup(bp.width)}
            onRemove={() => void run({ kind: "delete_node", node: w.node }).then((err) => (notice = err))}
          >
            {#if inGrid && span}
              <span class="span-stepper" role="group" aria-label={tr("Width")}>
                <span class="muted" title={tr("Columns out of 12 on this screen size")}>{tr("Width")}</span>
                <button class="icon-btn small" aria-label={tr("Narrower")} title={tr("Narrower")} onclick={() => stepSpan(-1)}>−</button>
                <output aria-label={tr("Columns")} title={tr("Columns out of 12 on this screen size")}>{effectiveSpan(bp.width, span)}</output>
                <button class="icon-btn small" aria-label={tr("Wider")} title={tr("Wider")} onclick={() => stepSpan(1)}>+</button>
              </span>
            {/if}
          </QuickBar>
          {/key}
        {/if}
        {#if dragging === "resize" && selBox && resizeSpan !== null}
          <div class="sel-box resizing" style:left="{selBox.left}px" style:top="{selBox.top}px" style:width="{selBox.width}px" style:height="{selBox.height}px">
            <span class="sel-label">{tr("span {1}", resizeSpan)}</span>
          </div>
        {/if}
        {#if dragging === "height" && selBox && resizeHeight !== null}
          <div class="sel-box resizing" style:left="{selBox.left}px" style:top="{selBox.top}px" style:width="{selBox.width}px" style:height="{resizeHeight * drawn * scale}px">
            <span class="sel-label">{tr("{1} px tall", resizeHeight)}</span>
          </div>
        {/if}
        {#if target}
          <div class="drop-indicator" class:empty={target.empty} style:left="{target.indicator.left}px" style:top="{target.indicator.top}px" style:width="{target.indicator.width}px" style:height="{target.indicator.height}px"></div>
        {/if}
      </div>
    </div>

    {#if stationView && stationView.widgets.length === 0 && !readOnly && !dragging && !allScreens}
      <BlankScreen {live} onPiece={addPiece} onFill={isBlank(stationView) ? onFill : undefined} />
    {/if}
    {#if previewOn && ir}
      <StatePreview {ir} {station} {runtime} overrides={stationOverrides} onChange={setOverride} {rev} />
    {/if}
  </div>
</section>
