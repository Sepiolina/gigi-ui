import { NETWORKS, type NetworkName } from "@gembarq/mock-sim";
import { SCREEN_LIMITS } from "../model/canvas.js";

/**
 * Studio panel layout: which panels are open and how big they are. Saved per user in
 * `localStorage` so Studio reopens the way it was left.
 */

/** `timeline` is the preview's log and trace in one list (A-40; it replaced `trace` and `log`). */
export type BottomTab = "code" | "problems" | "timeline";
/** What the left column shows: the outline, or (on Layout) the widget list (A-39). */
export type LeftTab = "outline" | "widgets";
/**
 * Design hides the code, Split shows it under the visual pane (the "Code below" toggle), Code
 * shows only the code (the Code place in the top nav, A-39).
 */
export type ViewMode = "design" | "split" | "code";

/** Where Play runs the app (A-71). */
export type PlayIn = "window" | "studio";

export interface StudioLayout {
  leftOpen: boolean;
  /**
   * The Inspector is open (A-39). It starts closed so the work area gets the room, opens when
   * something is picked, and stays open until closed.
   */
  rightOpen: boolean;
  /** Outline or widget list in the left column (A-39). */
  leftTab: LeftTab;
  bottomOpen: boolean;
  /** Code fills the middle column; the visual pane is hidden. */
  codeOnly: boolean;
  leftWidth: number;
  rightWidth: number;
  bottomHeight: number;
  bottomTab: BottomTab;
  /** Preview: the Simulator / Scenarios side panel. */
  simOpen: boolean;
  /** The Timeline also shows the runtime trace and the simulator's activity (A-40). */
  engineDetails: boolean;
  /** Edits reach the running Preview by themselves, on the same screen (A-41). */
  liveApply: boolean;
  /** Play opens a window of its own, or shows the app in Studio's Preview (A-71). */
  playIn: PlayIn;
  /** Room for the app in that window, in pixels. */
  playWidth: number;
  playHeight: number;
  /** The window stays in front of Studio (desktop only). */
  playOnTop: boolean;
  /** How the network to the made-up servers behaves (A-72). */
  network: NetworkName;
}

/** v2 (A-39): the Inspector starts closed and the widget list moved into the left column. */
export const LAYOUT_KEY = "gembarq.studio.layout.v2";

export const LIMITS = {
  left: { min: 200, max: 480 },
  right: { min: 240, max: 520 },
  bottom: { min: 120, max: 720 },
} as const;

/**
 * First-run layout: Design view, no code below (A-32) with the Inspector closed (A-39), so the canvas gets the
 * whole middle column.
 */
export const DEFAULT_LAYOUT: StudioLayout = {
  leftOpen: true,
  rightOpen: false,
  leftTab: "outline",
  bottomOpen: false,
  codeOnly: false,
  leftWidth: 240,
  rightWidth: 300,
  bottomHeight: 260,
  bottomTab: "code",
  simOpen: true,
  engineDetails: false,
  liveApply: true,
  playIn: "window",
  // What a client PC opens when nobody set a size for it.
  playWidth: 1280,
  playHeight: 800,
  playOnTop: false,
  network: "office",
};

export function clamp(n: number, lim: { min: number; max: number }): number {
  return Math.round(Math.min(lim.max, Math.max(lim.min, n)));
}

/** The room the screen or the sheet keeps, however wide the columns beside it were dragged. */
export const WORK_AREA = { width: 380, height: 220 } as const;
/** The activity bar and the gaps; the bars above and below the panels. */
const FRAME = { width: 54, height: 116 } as const;

/**
 * The sizes to draw in a window: as saved while there is room, else smaller, so the middle always
 * stays usable. The saved sizes come back with the room.
 */
export function fitPanels(l: StudioLayout, window: { width: number; height: number }, open: { left: boolean; right: boolean }): { left: number; right: number; bottom: number } {
  const room = window.width - FRAME.width - WORK_AREA.width;
  let left = l.leftWidth;
  let right = l.rightWidth;
  let over = (open.left ? left : 0) + (open.right ? right : 0) - room;
  if (over > 0 && open.right) {
    const cut = Math.min(over, right - LIMITS.right.min);
    right -= cut;
    over -= cut;
  }
  if (over > 0 && open.left) left -= Math.min(over, left - LIMITS.left.min);
  const bottom = Math.max(LIMITS.bottom.min, Math.min(l.bottomHeight, window.height - FRAME.height - WORK_AREA.height));
  return { left, right, bottom };
}

const TABS: readonly BottomTab[] = ["code", "problems", "timeline"];

/** Reads a saved layout; anything missing or malformed falls back to the default. */
export function parseLayout(raw: string | null | undefined): StudioLayout {
  if (!raw) return { ...DEFAULT_LAYOUT };
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return { ...DEFAULT_LAYOUT };
  }
  if (typeof v !== "object" || v === null) return { ...DEFAULT_LAYOUT };
  const o = v as Record<string, unknown>;
  const bool = (k: keyof StudioLayout): boolean => (typeof o[k] === "boolean" ? (o[k] as boolean) : (DEFAULT_LAYOUT[k] as boolean));
  const num = (k: "leftWidth" | "rightWidth" | "bottomHeight", lim: { min: number; max: number }): number =>
    typeof o[k] === "number" && Number.isFinite(o[k]) ? clamp(o[k] as number, lim) : DEFAULT_LAYOUT[k];
  const size = (k: "playWidth" | "playHeight"): number => (typeof o[k] === "number" && Number.isFinite(o[k]) ? clamp(o[k] as number, SCREEN_LIMITS) : DEFAULT_LAYOUT[k]);
  return {
    leftOpen: bool("leftOpen"),
    rightOpen: bool("rightOpen"),
    leftTab: o["leftTab"] === "widgets" ? "widgets" : "outline",
    bottomOpen: bool("bottomOpen"),
    codeOnly: bool("codeOnly"),
    leftWidth: num("leftWidth", LIMITS.left),
    rightWidth: num("rightWidth", LIMITS.right),
    bottomHeight: num("bottomHeight", LIMITS.bottom),
    bottomTab: TABS.includes(o["bottomTab"] as BottomTab)
      ? (o["bottomTab"] as BottomTab)
      : o["bottomTab"] === "trace" || o["bottomTab"] === "log"
        ? "timeline"
        : DEFAULT_LAYOUT.bottomTab,
    simOpen: bool("simOpen"),
    engineDetails: bool("engineDetails"),
    liveApply: bool("liveApply"),
    playIn: o["playIn"] === "studio" ? "studio" : "window",
    playWidth: size("playWidth"),
    playHeight: size("playHeight"),
    playOnTop: bool("playOnTop"),
    network: typeof o["network"] === "string" && Object.hasOwn(NETWORKS, o["network"]) ? (o["network"] as NetworkName) : DEFAULT_LAYOUT.network,
  };
}

export function loadLayout(storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): StudioLayout {
  try {
    return parseLayout(storage?.getItem(LAYOUT_KEY));
  } catch {
    return { ...DEFAULT_LAYOUT };
  }
}

export function saveLayout(layout: StudioLayout, storage: Pick<Storage, "setItem"> | undefined = globalThis.localStorage): void {
  try {
    storage?.setItem(LAYOUT_KEY, JSON.stringify(layout));
  } catch {
    // Private mode or a full quota: the layout just isn't remembered.
  }
}

export function viewModeOf(l: StudioLayout): ViewMode {
  if (l.codeOnly) return "code";
  return l.bottomOpen && l.bottomTab === "code" ? "split" : "design";
}

export function withViewMode(l: StudioLayout, mode: ViewMode): StudioLayout {
  switch (mode) {
    case "design":
      return { ...l, codeOnly: false, bottomOpen: false };
    case "split":
      return { ...l, codeOnly: false, bottomOpen: true, bottomTab: "code" };
    case "code":
      return { ...l, codeOnly: true, bottomOpen: true, bottomTab: "code" };
  }
}

/** Ctrl+J: open the bottom panel, or close it (leaving Code mode, which needs it). */
export function toggleBottom(l: StudioLayout): StudioLayout {
  return l.bottomOpen ? { ...l, bottomOpen: false, codeOnly: false } : { ...l, bottomOpen: true };
}

/** Opens the bottom panel on a tab; clicking the tab that is already showing closes the panel. */
export function showTab(l: StudioLayout, tab: BottomTab, toggle = false): StudioLayout {
  if (toggle && l.bottomOpen && l.bottomTab === tab && !l.codeOnly) return { ...l, bottomOpen: false };
  return { ...l, bottomOpen: true, bottomTab: tab, codeOnly: tab === "code" ? l.codeOnly : false };
}
