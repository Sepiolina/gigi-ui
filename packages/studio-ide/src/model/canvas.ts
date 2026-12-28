import { texts } from "../i18n/index.js";
import { BUILTIN_DESCRIPTORS, type DescriptorCatalog, type IrApp, type IrBehavior, type IrExpr, type IrWidget } from "@gembarq/ir-types";
import { SPAN_FROM } from "@gembarq/runtime-svelte";
import type { StationView, WidgetSpec, WidgetView } from "@gembarq/ir-types/edit";

export { SPAN_FROM };

/** Canvas breakpoints (RFC-001 §8.1): the station is laid out at the real window size. */
export interface Breakpoint {
  readonly id: string;
  readonly label: string;
  readonly width: number;
  readonly height: number;
  /** Where such a screen is found, in a few words. */
  readonly note?: string;
}

export const BREAKPOINTS: readonly Breakpoint[] = [
  { id: "1024", label: "1024 × 768", width: 1024, height: 768 },
  { id: "1366", label: "1366 × 768", width: 1366, height: 768 },
  { id: "1920", label: "1920 × 1080", width: 1920, height: 1080 },
];

/** More screens to try a layout on (A-56). */
export const MORE_SCREENS: readonly Breakpoint[] = texts(["note"], [
  { id: "800", label: "800 × 600", width: 800, height: 600, note: "Small panel PC" },
  { id: "1280w", label: "1280 × 800", width: 1280, height: 800, note: "Tablet, small laptop" },
  { id: "1280", label: "1280 × 1024", width: 1280, height: 1024, note: "Older square screen" },
  { id: "1080", label: "1080 × 1920", width: 1080, height: 1920, note: "Standing upright" },
  { id: "2560", label: "2560 × 1440", width: 2560, height: 1440, note: "Large screen" },
]);

/** Every screen offered in the Preview, small to large. */
export const ALL_SCREENS: readonly Breakpoint[] = [MORE_SCREENS[0]!, BREAKPOINTS[0]!, ...MORE_SCREENS.slice(1, 4), BREAKPOINTS[1]!, BREAKPOINTS[2]!, MORE_SCREENS[4]!];

/** Smallest and largest side of a screen of one's own, in pixels. */
export const SCREEN_LIMITS = { min: 320, max: 7680 } as const;

/** A screen size of one's own, or `null` while the numbers make none. */
export function ownScreen(width: number | null | undefined, height: number | null | undefined): Breakpoint | null {
  const ok = (n: number | null | undefined): n is number => typeof n === "number" && Number.isInteger(n) && n >= SCREEN_LIMITS.min && n <= SCREEN_LIMITS.max;
  if (!ok(width) || !ok(height)) return null;
  return { id: "own", label: `${width} × ${height}`, width, height };
}

/** What a behavior says before anything runs: 0 records and an empty path, not "none". */
function idleValue(ty: string | undefined): IrExpr {
  if (ty === "Int" || ty === "Float") return { op: "int", value: 0 };
  if (ty === "Bool") return { op: "bool", value: false };
  if (ty === "String") return { op: "string", value: "" };
  return ty?.startsWith("List<") ? { op: "list", items: [] } : { op: "null" };
}

/** The layout with the values of behaviors written in place. */
function idleLayout(layout: readonly IrWidget[], app: readonly IrBehavior[], own: readonly IrBehavior[]): IrWidget[] {
  return JSON.parse(JSON.stringify(layout), (_, v: unknown) => {
    const e = v as Extract<IrExpr, { op: "behavior_expr" }> | null;
    if (typeof e !== "object" || e?.op !== "behavior_expr") return v;
    // Nothing is wrong while an app is drawn: its folders can be reached (A-76).
    if (e.prop === "reachable") return { op: "bool", value: true };
    const kind = (e.scope === "app" ? app : own).find((b) => b.id === e.behavior)?.kind;
    return idleValue(kind ? BUILTIN_DESCRIPTORS.behaviors[kind]?.expressions[e.prop]?.ty : undefined);
  }) as IrWidget[];
}

/**
 * The IR the canvas renders: the station is entered directly and nothing reacts. Handler
 * bodies and guards are emptied (labels stay, so `login.busy` still evaluates) and behaviors are
 * dropped, so no timer, key listener or request ever runs in design mode.
 */
export function designIr(ir: IrApp, station: string): IrApp | null {
  const target = ir.stations.find((s) => s.name === station);
  if (!target) return null;
  const quiet = <H extends { body: unknown[]; guard: unknown[] }>(h: H): H => ({ ...h, body: [], guard: [] });
  return {
    ...ir,
    app: { ...ir.app, start_station: target.id },
    app_scope: { ...ir.app_scope, behaviors: [], handlers: ir.app_scope.handlers.map(quiet) },
    stations: ir.stations.map((s) => ({
      ...s,
      behaviors: [],
      handlers: s.handlers.map(quiet),
      layout: idleLayout(s.layout, ir.app_scope.behaviors, s.behaviors),
    })),
  };
}

/**
 * Maps IR widget ids to the view's widgets. The IR layout mirrors the source widget tree, so
 * the two trees are zipped by position; call it only with an IR built from the view's text.
 */
export function zipWidgets(
  ir: readonly IrWidget[],
  view: readonly WidgetView[],
  out: Map<number, WidgetView> = new Map(),
): Map<number, WidgetView> {
  const n = Math.min(ir.length, view.length);
  for (let i = 0; i < n; i++) {
    const a = ir[i]!;
    const b = view[i]!;
    if (a.kind !== b.kind) continue;
    out.set(a.id, b);
    zipWidgets(a.children, b.children, out);
  }
  return out;
}

/** Widget kinds the canvas accepts drops into (`Tabs` holds only `Tab`, `DataTable` only `Column`). */
export const DROP_CONTAINERS: ReadonlySet<string> = new Set(["Grid", "Flex", "Panel", "LockPanel", "Popup", "Tab"]);

/** Parent of `path` in a station's widget tree: the container widget, or `null` for a root widget. */
export function widgetParent(station: StationView, path: string): { parent: WidgetView | null; index: number } | null {
  const walk = (list: readonly WidgetView[], parent: WidgetView | null): { parent: WidgetView | null; index: number } | null => {
    for (let i = 0; i < list.length; i++) {
      const w = list[i]!;
      if (w.node.path === path) return { parent, index: i };
      const hit = walk(w.children, w);
      if (hit) return hit;
    }
    return null;
  };
  return walk(station.widgets, null);
}

/** `true` if `path` is `ancestor` or lies inside it. */
export function isWithin(path: string, ancestor: string): boolean {
  return path === ancestor || path.startsWith(`${ancestor}/`);
}

/** A widget the palette can insert, with sources for its required props. */
export interface PaletteItem {
  /** Unique key in the list: the kind, or `Flex.row` for a preset. */
  readonly id: string;
  readonly kind: string;
  readonly container: boolean;
  readonly spec: WidgetSpec;
  /** A preset's own words and icon, in place of the kind's (A-45). */
  readonly label?: string;
  readonly blurb?: string;
  readonly icon?: string;
}

/** `Flex` shows in the list as two ready-made layouts, which is how authors think of it (A-45). */
const FLEX_PRESETS: readonly { dir: string; label: string; blurb: string; icon: string }[] = texts(["label", "blurb"], [
  { dir: "row", label: "Row", blurb: "Puts items side by side (horizontal)", icon: "⇆" },
  { dir: "column", label: "Column", blurb: "Stacks items top to bottom (vertical)", icon: "⇅" },
]);

/** Buttons with a picture come ready to choose one (A-70). */
const PICTURE_BUTTON: { readonly label: string; readonly blurb: string } = texts(["label", "blurb"], [{ label: "Picture button", blurb: "A button with a photo, a drawing or an icon on it" }])[0]!;

const REQUIRED_DEFAULTS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  Badge: { text: '"Badge"' },
  Button: { text: '"Button"' },
  DataTable: { rows: "[]" },
  Heading: { text: '"Heading"' },
  Image: { src: '""' },
  KeyValue: { items: "[]" },
  LogView: { rows: "[]", text: "row" },
  ProgressBar: { value: "0" },
  Select: { options: "[]" },
  StatusBanner: { text: '"Status"' },
  Text: { text: '"Text"' },
};

/** Fallback source for a required prop the table above does not cover. */
function defaultFor(ty: string): string {
  if (ty.startsWith("List") || ty.startsWith("Expr<List")) return "[]";
  if (/Int|Float|Number/.test(ty)) return "0";
  if (ty.includes("Bool")) return "false";
  return '""';
}

/**
 * Palette entries: every widget except `Column` and `Tab`, which live only inside their parents;
 * `Flex` comes as Row and Column, and `Button` with a picture as well.
 */
export function palette(catalog: DescriptorCatalog = BUILTIN_DESCRIPTORS): PaletteItem[] {
  return Object.values(catalog.widgets)
    .filter((w) => w.kind !== "Column" && w.kind !== "Tab")
    .map((w) => {
      const props = Object.entries(w.props)
        .filter(([, d]) => d.required)
        .map(([name, d]) => ({ name, exprSrc: REQUIRED_DEFAULTS[w.kind]?.[name] ?? defaultFor(d.ty) }));
      return [{ id: w.kind, kind: w.kind, container: w.container, spec: { kind: w.kind, props, children: [] } }];
    })
    .flatMap((items): PaletteItem[] =>
      items[0]!.kind === "Button"
        ? [...items, { ...items[0]!, id: "Button.picture", ...PICTURE_BUTTON, icon: "▣", spec: { kind: "Button", props: [{ name: "text", exprSrc: '"Button"' }, { name: "picture", exprSrc: '""' }], children: [] } }]
        : items[0]!.kind !== "Flex"
        ? items
        : FLEX_PRESETS.map((p) => ({
            ...items[0]!,
            id: `Flex.${p.dir}`,
            label: p.label,
            blurb: p.blurb,
            icon: p.icon,
            spec: { kind: "Flex", props: [{ name: "direction", exprSrc: `"${p.dir}"` }, { name: "gap", exprSrc: "12" }], children: [] },
          })),
    )
    .sort((a, b) => Number(b.container) - Number(a.container) || a.kind.localeCompare(b.kind));
}

/** Box of a child widget on screen. */
export interface Rect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** Room kept above a picked widget for its name tag, in px. */
const NAME_TAG = 26;

/**
 * Where a picked widget's quick bar goes (A-53): above it, below it, beside it, or on the first
 * free line further down, so that it never covers another widget. All in canvas px.
 */
export function barSpot(
  picked: Rect,
  others: readonly Rect[],
  bar: { readonly width: number; readonly height: number },
  frame: { readonly width: number; readonly height: number },
): { left: number; top: number } {
  const gap = 8;
  const left = Math.max(0, Math.min(picked.left, frame.width - bar.width));
  const free = (x: number, y: number): boolean =>
    y >= 0 &&
    y + bar.height <= frame.height &&
    x + bar.width <= frame.width &&
    ![...others, picked].some((r) => x < r.right && r.left < x + bar.width && y < r.bottom && r.top < y + bar.height);
  const tries = [
    { left, top: picked.top - NAME_TAG - bar.height },
    { left, top: picked.bottom + gap },
    { left: picked.right + gap, top: picked.top },
  ];
  for (let top = picked.bottom + gap; top + bar.height <= frame.height; top += gap) tries.push({ left, top });
  // A full screen: under the frame.
  return tries.find((t) => free(t.left, t.top)) ?? { left, top: frame.height + gap };
}

/**
 * Insertion index for a drop at `(x, y)` among a container's children (in source order).
 * `row` / `column` are flex axes; `grid` reads in rows (a child on the pointer's row decides by
 * x, otherwise by y).
 */
export function dropIndex(children: readonly Rect[], x: number, y: number, layout: "grid" | "row" | "column"): number {
  for (let i = 0; i < children.length; i++) {
    const r = children[i]!;
    const cx = (r.left + r.right) / 2;
    const cy = (r.top + r.bottom) / 2;
    if (layout === "row" && x < cx) return i;
    if (layout === "column" && y < cy) return i;
    if (layout === "grid") {
      if (y < r.top) return i;
      if (y <= r.bottom && x < cx) return i;
    }
  }
  return children.length;
}

/**
 * `move_node.index` counts the new parent's children without the moved node, so a move later
 * in the same container is one less. Returns `null` when the drop would not move anything.
 */
export function moveIndex(sameParent: boolean, from: number, to: number): number | null {
  if (!sameParent) return to;
  if (to === from || to === from + 1) return null;
  return to > from ? to - 1 : to;
}

// ---- span (Grid columns per breakpoint) -----------------------------------------------------

/** `span` as written: one number for every width, or `{ sm, md?, lg? }`. */
export interface SpanValue {
  sm?: number;
  md?: number;
  lg?: number;
}

/** Parses a `span` prop source; `null` if it is not a literal the canvas can edit. */
export function parseSpan(src: string | null | undefined): SpanValue | null {
  if (src === null || src === undefined) return {};
  const s = src.trim();
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return { sm: n, md: n, lg: n };
  }
  const m = /^\{\s*(.*?)\s*,?\s*\}$/s.exec(s);
  if (!m) return null;
  const out: SpanValue = {};
  for (const part of m[1]!.split(",").map((p) => p.trim()).filter(Boolean)) {
    const kv = /^(sm|md|lg)\s*:\s*(\d+)$/.exec(part);
    if (!kv) return null;
    out[kv[1] as keyof SpanValue] = Number(kv[2]);
  }
  return out;
}

/** Columns a widget spans at `width` (12 when not written). */
export function effectiveSpan(width: number, span: SpanValue): number {
  const sm = span.sm ?? 12;
  const md = span.md ?? sm;
  const lg = span.lg ?? md;
  return width >= SPAN_FROM.lg ? lg : width >= SPAN_FROM.md ? md : sm;
}

/**
 * Source for `span` after setting the columns used at `width`. Wider breakpoints that fell
 * back to the edited value keep their old width, so editing at 1024 never changes 1366.
 */
export function setSpan(span: SpanValue, width: number, cols: number): string {
  const sm = span.sm ?? 12;
  const md = span.md;
  const lg = span.lg ?? md ?? sm;
  let next: SpanValue;
  if (width >= SPAN_FROM.lg) next = { sm, ...(md !== undefined ? { md } : {}), lg: cols };
  else if (md !== undefined && width < SPAN_FROM.md) next = { sm: cols, md, lg };
  else if (md !== undefined) next = { sm, md: cols, lg };
  else next = { sm: cols, lg };
  const vals = [next.sm, next.md ?? next.sm, next.lg ?? next.md ?? next.sm];
  if (vals.every((v) => v === vals[0])) return String(vals[0]);
  const parts = (["sm", "md", "lg"] as const).filter((k) => next[k] !== undefined).map((k) => `${k}: ${next[k]}`);
  return `{ ${parts.join(", ")} }`;
}

/** One `InputFlow` of a station, with its steps as widget names in order (A-31). */
export interface FlowSteps {
  readonly flow: string;
  readonly steps: readonly string[];
}

/** Reads every `InputFlow`'s `steps: [a, b, c]` list, for the canvas step badges. */
export function flowSteps(station: StationView | null): FlowSteps[] {
  if (!station) return [];
  const out: FlowSteps[] = [];
  for (const b of station.behaviors) {
    if (b.kind !== "InputFlow") continue;
    const src = b.props.find((p) => p.name === "steps")?.exprSrc ?? "";
    const inner = /^\s*\[([\s\S]*)\]\s*$/.exec(src)?.[1];
    if (inner === undefined) continue;
    const steps = inner
      .split(",")
      .map((s) => s.trim())
      .filter((s) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(s));
    out.push({ flow: b.name, steps });
  }
  return out;
}

/** Canvas zoom levels the − / + buttons and Ctrl+wheel step through (A-32). */
export const ZOOM_STEPS: readonly number[] = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.25, 1.5, 2];

/** Next zoom level from `current` (which may be a fitted value between steps). */
export function stepZoom(current: number, dir: 1 | -1): number {
  if (dir > 0) return ZOOM_STEPS.find((z) => z > current + 0.001) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1]!;
  return [...ZOOM_STEPS].reverse().find((z) => z < current - 0.001) ?? ZOOM_STEPS[0]!;
}
