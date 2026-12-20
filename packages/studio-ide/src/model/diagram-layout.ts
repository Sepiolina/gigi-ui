/**
 * Diagram layout for the Diagrams pane (A-35). The engine gives plain graphs (`Diagram`: nodes,
 * edges, swimlanes); this module sizes the boxes, lays them out with ELK's layered algorithm,
 * fits swimlane diagrams into horizontal bands, and draws a standalone SVG for export. Shape
 * geometry lives here so the pane and the exported file look the same.
 */
import type { DiagnosticView, Diagram, DiagramNode, Span } from "@gembarq/ir-types/edit";

/** A point in diagram coordinates. */
export interface Point {
  x: number;
  y: number;
}

/** A node with its box. `hidden` counts the nodes folded inside it. */
export interface PlacedNode extends DiagramNode {
  x: number;
  y: number;
  w: number;
  h: number;
  lines: string[];
  hidden: number;
}

/** An arrow with its route and label box. */
export interface PlacedEdge {
  from: string;
  to: string;
  label: string | null;
  dashed: boolean;
  points: Point[];
  labelAt: { x: number; y: number; w: number; h: number } | null;
}

/** A swimlane band. */
export interface PlacedLane {
  id: string;
  label: string;
  y: number;
  h: number;
}

/** A diagram ready to draw. */
export interface DiagramLayout {
  width: number;
  height: number;
  nodes: PlacedNode[];
  edges: PlacedEdge[];
  lanes: PlacedLane[];
  /** Left gutter that holds the lane names (0 without lanes). */
  gutter: number;
}

export const CHAR_W = 6.8;
export const LINE_H = 16;
const PAD_X = 14;
const PAD_Y = 9;
const MAX_CHARS = 30;
const MARGIN = 24;
const LANE_GUTTER = 128;
const LANE_PAD = 18;

/** Word-wraps a label to lines of at most `max` characters; long words are cut. */
export function wrapLabel(text: string, max = MAX_CHARS): string[] {
  const lines: string[] = [];
  let line = "";
  for (const raw of text.split(/\s+/).filter(Boolean)) {
    let word = raw;
    while (word.length > max) {
      if (line) {
        lines.push(line);
        line = "";
      }
      lines.push(word.slice(0, max - 1) + "-");
      word = word.slice(max - 1);
    }
    if (!line) line = word;
    else if (line.length + 1 + word.length <= max) line += ` ${word}`;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line || lines.length === 0) lines.push(line);
  return lines;
}

/** Box size for a shape and its wrapped label. */
export function nodeSize(shape: string, lines: string[]): { w: number; h: number } {
  const textW = Math.max(...lines.map((l) => l.length)) * CHAR_W;
  const textH = lines.length * LINE_H;
  switch (shape) {
    case "start":
    case "end":
      return { w: Math.max(64, textW + 30), h: 32 };
    case "decision":
      return { w: Math.max(120, textW + 2 * PAD_X + 28), h: textH + 2 * PAD_Y + 8 };
    case "state":
      return { w: Math.max(88, textW + 2 * PAD_X + 8), h: Math.max(36, textH + 2 * PAD_Y) };
    case "field":
      return { w: Math.max(96, textW + 2 * PAD_X + 16), h: Math.max(36, textH + 2 * PAD_Y) };
    default:
      return { w: Math.max(96, textW + 2 * PAD_X), h: textH + 2 * PAD_Y };
  }
}

/** Number of nodes inside each group (directly or through nested groups). */
export function groupSizes(d: Diagram): Map<string, number> {
  const parent = new Map<string, string>();
  for (const n of d.nodes) if (n.group) parent.set(n.id, n.group);
  const sizes = new Map<string, number>();
  for (const n of d.nodes) {
    const seen = new Set<string>();
    for (let g = parent.get(n.id); g !== undefined && !seen.has(g); g = parent.get(g)) {
      seen.add(g);
      sizes.set(g, (sizes.get(g) ?? 0) + 1);
    }
  }
  return sizes;
}

/**
 * The worst problem inside each node: a diagnostic marks the innermost node whose source span
 * holds it, so an action's error shows on the action and not on its whole event.
 */
export function problemsByNode(nodes: readonly DiagramNode[], diagnostics: readonly DiagnosticView[]): Map<string, "error" | "warning"> {
  const out = new Map<string, "error" | "warning">();
  const located = nodes.filter((n): n is DiagramNode & { span: Span } => !!n.span);
  for (const d of diagnostics) {
    let best: (DiagramNode & { span: Span }) | null = null;
    for (const n of located) {
      if (n.span.from <= d.span.from && d.span.from < Math.max(n.span.to, n.span.from + 1)) {
        if (!best || n.span.to - n.span.from < best.span.to - best.span.from) best = n;
      }
    }
    if (!best) continue;
    const sev = d.severity === "warning" ? "warning" : "error";
    if (out.get(best.id) !== "error") out.set(best.id, sev);
  }
  return out;
}

/** SVG path of a node's outline, in its own box (0,0)–(w,h). */
export function shapePath(shape: string, w: number, h: number): string {
  const r = (rx: number) =>
    `M${rx} 0H${w - rx}A${rx} ${rx} 0 0 1 ${w} ${rx}V${h - rx}A${rx} ${rx} 0 0 1 ${w - rx} ${h}H${rx}A${rx} ${rx} 0 0 1 0 ${h - rx}V${rx}A${rx} ${rx} 0 0 1 ${rx} 0Z`;
  switch (shape) {
    case "start":
    case "end":
    case "event":
    case "state":
      return r(Math.min(h / 2, shape === "state" ? 12 : h / 2));
    case "decision": {
      const k = 14;
      return `M${k} 0H${w - k}L${w} ${h / 2}L${w - k} ${h}H${k}L0 ${h / 2}Z`;
    }
    case "loop":
      return `M0 8Q0 0 8 0H${w - 8}Q${w} 0 ${w} 8V${h}H0Z`;
    case "goto":
      return `M0 0H${w - 14}L${w} ${h / 2}L${w - 14} ${h}H0Z`;
    case "field":
      return `M10 0H${w}L${w - 10} ${h}H0Z`;
    case "call":
      return `M0 0H${w}V${h}H0ZM7 0V${h}M${w - 7} 0V${h}`;
    case "screen":
      return `M0 6Q0 0 6 0H${w - 6}Q${w} 0 ${w} 6V${h - 6}Q${w} ${h} ${w - 6} ${h}H6Q0 ${h} 0 ${h - 6}ZM0 12H${w}`;
    default:
      return r(6);
  }
}

/** Rounded orthogonal path through `points`. */
export function edgePath(points: readonly Point[], radius = 6): string {
  if (points.length === 0) return "";
  const [first, ...rest] = points as [Point, ...Point[]];
  let d = `M${round(first.x)} ${round(first.y)}`;
  for (let i = 0; i < rest.length; i++) {
    const p = rest[i]!;
    const prev = i === 0 ? first : rest[i - 1]!;
    const next = rest[i + 1];
    if (!next) {
      d += `L${round(p.x)} ${round(p.y)}`;
      break;
    }
    const r1 = Math.min(radius, dist(prev, p) / 2);
    const r2 = Math.min(radius, dist(p, next) / 2);
    const a = toward(p, prev, r1);
    const b = toward(p, next, r2);
    d += `L${round(a.x)} ${round(a.y)}Q${round(p.x)} ${round(p.y)} ${round(b.x)} ${round(b.y)}`;
  }
  return d;
}

function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
function toward(from: Point, to: Point, by: number): Point {
  const len = dist(from, to) || 1;
  return { x: from.x + ((to.x - from.x) * by) / len, y: from.y + ((to.y - from.y) * by) / len };
}
function round(n: number): number {
  return Math.round(n * 10) / 10;
}

// --- ELK ----------------------------------------------------------------------------------

interface ElkSection {
  startPoint: Point;
  endPoint: Point;
  bendPoints?: Point[];
}
interface ElkLabel {
  text: string;
  width: number;
  height: number;
  x?: number;
  y?: number;
}
interface ElkEdge {
  id: string;
  sources: string[];
  targets: string[];
  labels?: ElkLabel[];
  sections?: ElkSection[];
}
interface ElkNode {
  id: string;
  width?: number;
  height?: number;
  x?: number;
  y?: number;
  children?: ElkNode[];
  edges?: ElkEdge[];
  layoutOptions?: Record<string, string>;
}
interface Elk {
  layout(graph: ElkNode): Promise<ElkNode>;
}

let elk: Promise<Elk> | null = null;
/** ELK is loaded on first use, so Studio starts without it. */
function loadElk(): Promise<Elk> {
  elk ??= import("elkjs/lib/elk.bundled.js").then((m) => {
    const Ctor = (m as unknown as { default: new () => Elk }).default;
    return new Ctor();
  });
  return elk;
}

/** Lays out a diagram. `hidden` gives the folded-node count shown on group nodes. */
export async function layoutDiagram(d: Diagram, hidden: ReadonlyMap<string, number> = new Map()): Promise<DiagramLayout> {
  const sized = d.nodes.map((n) => {
    const lines = wrapLabel(n.label);
    return { ...n, lines, ...nodeSize(n.shape, lines), x: 0, y: 0, hidden: hidden.get(n.id) ?? 0 } satisfies PlacedNode;
  });
  if ((d.lanes ?? []).length > 0) return laneLayout(d, sized);
  if (d.kind === "input") return chainLayout(d, sized);
  const graph: ElkNode = {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": d.direction === "LR" ? "RIGHT" : "DOWN",
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.spacing.nodeNode": "28",
      "elk.layered.spacing.nodeNodeBetweenLayers": "48",
      "elk.layered.spacing.edgeNodeBetweenLayers": "20",
      "elk.spacing.edgeLabel": "4",
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
      "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
      "elk.padding": `[top=${MARGIN},left=${MARGIN},bottom=${MARGIN},right=${MARGIN}]`,
    },
    children: sized.map((n) => ({ id: n.id, width: n.w, height: n.h })),
    edges: d.edges.map((e, i) => ({
      id: `e${i}`,
      sources: [e.from],
      targets: [e.to],
      labels: e.label ? [{ text: e.label, width: labelWidth(e.label), height: LINE_H }] : [],
    })),
  };
  const out = await (await loadElk()).layout(graph);
  const pos = new Map((out.children ?? []).map((c) => [c.id, c]));
  for (const n of sized) {
    const p = pos.get(n.id);
    n.x = p?.x ?? 0;
    n.y = p?.y ?? 0;
  }
  const edges: PlacedEdge[] = d.edges.map((e, i) => {
    const r = out.edges?.find((x) => x.id === `e${i}`);
    const s = r?.sections?.[0];
    const points = s ? [s.startPoint, ...(s.bendPoints ?? []), s.endPoint] : [];
    const l = r?.labels?.[0];
    return {
      from: e.from,
      to: e.to,
      label: e.label ?? null,
      dashed: e.style === "dashed",
      points,
      labelAt: l && e.label ? { x: l.x ?? 0, y: l.y ?? 0, w: l.width, h: l.height } : null,
    };
  });
  return {
    width: (out.width ?? 0) as number,
    height: (out.height ?? 0) as number,
    nodes: sized,
    edges,
    lanes: [],
    gutter: 0,
  };
}

function labelWidth(text: string): number {
  return text.length * (CHAR_W - 0.6) + 10;
}

/**
 * Swimlanes: each event is a block of columns (trigger, handler, what it does), and the blocks
 * run left to right in source order. A box sits in its lane's band; boxes of one block, column
 * and lane stack. Answers (dashed) do not count for columns.
 */
function laneLayout(d: Diagram, nodes: PlacedNode[]): DiagramLayout {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const solid = d.edges.filter((e) => e.style !== "dashed" && byId.has(e.from) && byId.has(e.to));
  // Blocks: connected parts, in node order.
  const block = new Map<string, number>();
  const neighbours = new Map<string, string[]>();
  for (const e of d.edges) {
    neighbours.set(e.from, [...(neighbours.get(e.from) ?? []), e.to]);
    neighbours.set(e.to, [...(neighbours.get(e.to) ?? []), e.from]);
  }
  let blocks = 0;
  for (const n of nodes) {
    if (block.has(n.id)) continue;
    const stack = [n.id];
    block.set(n.id, blocks);
    while (stack.length > 0) {
      for (const m of neighbours.get(stack.pop()!) ?? []) {
        if (!block.has(m)) {
          block.set(m, blocks);
          stack.push(m);
        }
      }
    }
    blocks++;
  }
  // Columns: longest path along solid edges (bounded, in case of a cycle).
  const col = new Map(nodes.map((n) => [n.id, 0]));
  for (let round = 0; round < nodes.length; round++) {
    let changed = false;
    for (const e of solid) {
      const c = (col.get(e.from) ?? 0) + 1;
      if (c > (col.get(e.to) ?? 0)) {
        col.set(e.to, c);
        changed = true;
      }
    }
    if (!changed) break;
  }
  const used = (d.lanes ?? []).filter((l) => nodes.some((n) => n.lane === l.id));
  const laneOf = (n: PlacedNode) => (used.some((l) => l.id === n.lane) ? n.lane! : used[0]?.id ?? "");
  const key = (b: number, c: number, lane: string) => `${b}|${c}|${lane}`;
  const cells = new Map<string, PlacedNode[]>();
  for (const n of nodes) {
    const k = key(block.get(n.id) ?? 0, col.get(n.id) ?? 0, laneOf(n));
    cells.set(k, [...(cells.get(k) ?? []), n]);
  }
  const GAP_Y = 12;
  const GAP_X = 40;
  const BLOCK_GAP = 56;
  // Lane heights: the tallest stack in any cell of that lane.
  const laneH = new Map<string, number>();
  for (const [k, list] of cells) {
    const lane = k.split("|").slice(2).join("|");
    const h = list.reduce((a, n) => a + n.h, 0) + GAP_Y * (list.length - 1);
    laneH.set(lane, Math.max(laneH.get(lane) ?? 0, h));
  }
  const placed: PlacedLane[] = [];
  let y = MARGIN;
  for (const l of used) {
    const h = (laneH.get(l.id) ?? 0) + 2 * LANE_PAD;
    placed.push({ id: l.id, label: l.label, y, h });
    y += h;
  }
  const laneTop = new Map(placed.map((l) => [l.id, l.y]));
  let x = LANE_GUTTER + MARGIN;
  for (let b = 0; b < blocks; b++) {
    const members = nodes.filter((n) => block.get(n.id) === b);
    const cols = Math.max(...members.map((n) => col.get(n.id) ?? 0)) + 1;
    for (let c = 0; c < cols; c++) {
      const inCol = members.filter((n) => (col.get(n.id) ?? 0) === c);
      if (inCol.length === 0) continue;
      const w = Math.max(...inCol.map((n) => n.w));
      for (const l of used) {
        const list = cells.get(key(b, c, l.id)) ?? [];
        const total = list.reduce((a, n) => a + n.h, 0) + GAP_Y * Math.max(0, list.length - 1);
        let ny = (laneTop.get(l.id) ?? 0) + LANE_PAD + ((laneH.get(l.id) ?? 0) - total) / 2;
        for (const n of list) {
          n.x = x + (w - n.w) / 2;
          n.y = ny;
          ny += n.h + GAP_Y;
        }
      }
      x += w + GAP_X;
    }
    x += BLOCK_GAP - GAP_X;
  }
  const edges: PlacedEdge[] = d.edges.flatMap((e) => {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (!a || !b) return [];
    const points = laneRoute(a, b, e.style === "dashed");
    const mid = midpoint(points);
    return [
      {
        from: e.from,
        to: e.to,
        label: e.label ?? null,
        dashed: e.style === "dashed",
        points,
        labelAt: e.label ? { x: mid.x - labelWidth(e.label) / 2, y: mid.y - LINE_H / 2, w: labelWidth(e.label), h: LINE_H } : null,
      },
    ];
  });
  const width = Math.max(x - BLOCK_GAP + MARGIN, LANE_GUTTER + 200);
  return { width, height: y + MARGIN, nodes, edges, lanes: placed, gutter: LANE_GUTTER };
}

/**
 * A field order is a line: boxes left to right along the solid arrows, forward arrows between
 * them with their label above, and dashed (Backspace) arrows looping underneath.
 */
function chainLayout(d: Diagram, nodes: PlacedNode[]): DiagramLayout {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const next = new Map(d.edges.filter((e) => e.style !== "dashed").map((e) => [e.from, e.to]));
  const targets = new Set(next.values());
  const order: PlacedNode[] = [];
  const seen = new Set<string>();
  for (let id = nodes.find((n) => !targets.has(n.id))?.id; id && !seen.has(id); id = next.get(id)) {
    seen.add(id);
    const n = byId.get(id);
    if (n) order.push(n);
  }
  for (const n of nodes) if (!seen.has(n.id)) order.push(n);
  const GAP = 96;
  const rowH = Math.max(...order.map((n) => n.h));
  const top = MARGIN + LINE_H + 8;
  let x = MARGIN;
  for (const n of order) {
    n.x = x;
    n.y = top + (rowH - n.h) / 2;
    x += n.w + GAP;
  }
  const mid = top + rowH / 2;
  const below = top + rowH + 16;
  const edges: PlacedEdge[] = d.edges.flatMap((e): PlacedEdge[] => {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (!a || !b) return [];
    const dashed = e.style === "dashed";
    const label = e.label ?? null;
    const lw = label ? labelWidth(label) : 0;
    if (!dashed) {
      const x1 = a.x + a.w;
      const x2 = b.x;
      return [{ from: e.from, to: e.to, label, dashed, points: [{ x: x1, y: mid }, { x: x2, y: mid }], labelAt: label ? { x: (x1 + x2) / 2 - lw / 2, y: mid - LINE_H - 4, w: lw, h: LINE_H } : null }];
    }
    // Leave from the left part of a box and arrive at the right part, so neighbours don't meet.
    const sx = a.x + a.w * 0.35;
    const ex = b.x + b.w * 0.65;
    const points = [
      { x: sx, y: a.y + a.h },
      { x: sx, y: below },
      { x: ex, y: below },
      { x: ex, y: b.y + b.h },
    ];
    return [{ from: e.from, to: e.to, label, dashed, points, labelAt: label ? { x: (sx + ex) / 2 - lw / 2, y: below + 2, w: lw, h: LINE_H } : null }];
  });
  return { width: x - GAP + MARGIN, height: below + LINE_H + 6 + MARGIN, nodes, edges, lanes: [], gutter: 0 };
}

function laneRoute(a: PlacedNode, b: PlacedNode, back: boolean): Point[] {
  const ay = a.y + a.h / 2;
  const by = b.y + b.h / 2;
  if (!back && b.x >= a.x + a.w + 12) {
    const mx = a.x + a.w + Math.min(24, (b.x - a.x - a.w) / 2);
    return [
      { x: a.x + a.w, y: ay },
      { x: mx, y: ay },
      { x: mx, y: by },
      { x: b.x, y: by },
    ];
  }
  if (back && a.x >= b.x + b.w + 12) {
    // An answer: from the left of the callee back up to the asker's lower edge.
    const ex = b.x + b.w - 14;
    return [
      { x: a.x, y: a.y + a.h - 8 },
      { x: ex, y: a.y + a.h - 8 },
      { x: ex, y: b.y + (by > ay ? 0 : b.h) },
    ];
  }
  const down = by > ay;
  const ax = a.x + a.w / 2;
  const bx = b.x + b.w / 2;
  const sy = down ? a.y + a.h : a.y;
  const ey = down ? b.y : b.y + b.h;
  const my = (sy + ey) / 2;
  return [
    { x: ax, y: sy },
    { x: ax, y: my },
    { x: bx, y: my },
    { x: bx, y: ey },
  ];
}

function midpoint(points: readonly Point[]): Point {
  if (points.length < 2) return points[0] ?? { x: 0, y: 0 };
  const i = Math.floor((points.length - 1) / 2);
  const a = points[i]!;
  const b = points[i + 1]!;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

// --- Export ---------------------------------------------------------------------------------

/** Colours of the exported SVG (light, printable). */
const EXPORT = {
  bg: "#ffffff",
  text: "#1b2430",
  muted: "#5b6675",
  line: "#7a8595",
  lane: ["#f5f7fa", "#eef2f7"],
  fill: {
    start: "#e7f5ec",
    end: "#e7f5ec",
    screen: "#eaf1ff",
    event: "#fff4e0",
    decision: "#f3ecff",
    loop: "#f3ecff",
    call: "#e6f6f8",
    goto: "#eaf1ff",
    state: "#eaf1ff",
    field: "#f5f7fa",
    note: "#f5f7fa",
    action: "#ffffff",
  } as Record<string, string>,
};

function xml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** A standalone SVG file of a laid-out diagram, for export and docs. */
export function diagramSvg(l: DiagramLayout, title: string): string {
  const out: string[] = [];
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(l.width)}" height="${Math.ceil(l.height)}" viewBox="0 0 ${Math.ceil(l.width)} ${Math.ceil(l.height)}" font-family="Inter, 'Segoe UI', system-ui, sans-serif" font-size="12">`,
    `<title>${xml(title)}</title>`,
    `<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" fill="${EXPORT.line}"/></marker></defs>`,
    `<rect width="100%" height="100%" fill="${EXPORT.bg}"/>`,
  );
  l.lanes.forEach((lane, i) => {
    out.push(
      `<rect x="0" y="${lane.y}" width="${l.width}" height="${lane.h}" fill="${EXPORT.lane[i % 2]}"/>`,
      `<path d="M0 ${lane.y}H${l.width}M0 ${lane.y + lane.h}H${l.width}M${l.gutter} ${lane.y}V${lane.y + lane.h}" stroke="#d5dbe3"/>`,
      `<text x="14" y="${lane.y + lane.h / 2 + 4}" fill="${EXPORT.muted}" font-weight="600">${xml(lane.label)}</text>`,
    );
  });
  for (const e of l.edges) {
    out.push(`<path d="${edgePath(e.points)}" fill="none" stroke="${EXPORT.line}" stroke-width="1.4"${e.dashed ? ' stroke-dasharray="5 4"' : ""} marker-end="url(#arrow)"/>`);
    if (e.labelAt && e.label) {
      const { x, y, w, h } = e.labelAt;
      out.push(
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="3" fill="${EXPORT.bg}" opacity="0.92"/>`,
        `<text x="${x + w / 2}" y="${y + h - 4}" text-anchor="middle" fill="${EXPORT.muted}" font-size="11">${xml(e.label)}</text>`,
      );
    }
  }
  for (const n of l.nodes) {
    const fill = EXPORT.fill[n.shape] ?? EXPORT.fill["action"];
    out.push(`<g transform="translate(${round(n.x)} ${round(n.y)})">`);
    out.push(`<path d="${shapePath(n.shape, n.w, n.h)}" fill="${fill}" stroke="${EXPORT.line}" stroke-width="1.2"/>`);
    out.push(...labelSvg(n).map((t) => `<text x="${t.x}" y="${t.y}" text-anchor="middle" fill="${EXPORT.text}">${xml(t.text)}</text>`));
    if (n.hidden > 0) out.push(`<text x="${n.w - 6}" y="-4" text-anchor="end" fill="${EXPORT.muted}" font-size="10">+${n.hidden} folded</text>`);
    out.push(`</g>`);
  }
  out.push(`</svg>`);
  return out.join("\n") + "\n";
}

/** Positions of a node's label lines, centred in its box (the screen shape has a title bar). */
export function labelSvg(n: Pick<PlacedNode, "lines" | "w" | "h" | "shape">): { x: number; y: number; text: string }[] {
  const top = n.shape === "screen" ? 6 : 0;
  const start = top + (n.h - top - n.lines.length * LINE_H) / 2 + LINE_H - 4;
  return n.lines.map((text, i) => ({ x: round(n.w / 2), y: round(start + i * LINE_H), text }));
}
