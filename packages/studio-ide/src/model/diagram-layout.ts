/**
 * Diagram layout for the Diagrams pane (A-35). The engine gives plain graphs (`Diagram`: nodes,
 * edges, swimlanes); this module sizes the boxes, lays them out with ELK's layered algorithm,
 * fits swimlane diagrams into horizontal bands, and draws a standalone SVG for export. Shape
 * geometry lives here so the pane and the exported file look the same.
 *
 * The official style (A-37) draws the classic black-and-white flowchart: true diamonds, square
 * boxes, square line bends, and fixed exits: every line leaves a box at the middle of its bottom
 * side and enters at the middle of its top side, and a decision sends "Yes" out of its bottom
 * corner and "No" out of its right corner.
 */
import { listTexts, tr } from "../i18n/index.js";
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
  /** Drawn without an arrowhead: the line goes on behind a text. */
  readonly plain?: boolean;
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
  /** Drawn in the official flowchart style (A-37). */
  official?: boolean;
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
  // The app map is small and only makes sense as a whole: nothing in it folds.
  if (d.kind === "map") return new Map();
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

/** Longest line of a decision's label in the official style, so the diamond stays compact. */
const OFFICIAL_DECISION_CHARS = 18;

/** Box size for a shape in the official style: decisions are diamonds that hold their text. */
export function officialNodeSize(shape: string, lines: string[]): { w: number; h: number } {
  const textW = Math.max(...lines.map((l) => l.length)) * CHAR_W;
  const textH = lines.length * LINE_H;
  switch (shape) {
    case "decision":
      // The text box's corners stay inside the diamond: textW / w + textH / h <= 1.
      return { w: Math.max(132, Math.round(textW * 1.7 + 28)), h: Math.max(72, Math.round(textH * 2.4 + 16)) };
    case "goto":
      // An off-page connector: the label sits above the point.
      return { w: Math.max(96, textW + 2 * PAD_X), h: textH + 2 * PAD_Y + 14 };
    case "loop":
      return { w: Math.max(110, textW + 2 * PAD_X + 28), h: Math.max(40, textH + 2 * PAD_Y) };
    default:
      return nodeSize(shape, lines);
  }
}

/** Outline of a node in the official style: the classic flowchart symbols. */
function officialShapePath(shape: string, w: number, h: number): string | null {
  switch (shape) {
    case "decision":
      return `M${w / 2} 0L${w} ${h / 2}L${w / 2} ${h}L0 ${h / 2}Z`;
    case "loop": {
      // Preparation (hexagon).
      const k = Math.min(16, w / 6);
      return `M${k} 0H${w - k}L${w} ${h / 2}L${w - k} ${h}H${k}L0 ${h / 2}Z`;
    }
    case "goto": {
      // Off-page connector (pentagon pointing down).
      const t = Math.min(14, h / 3);
      return `M0 0H${w}V${h - t}L${w / 2} ${h}L0 ${h - t}Z`;
    }
    case "call":
      // Predefined process.
      return `M0 0H${w}V${h}H0ZM9 0V${h}M${w - 9} 0V${h}`;
    case "start":
    case "end":
    case "move":
      return null;
    default:
      return `M0 0H${w}V${h}H0Z`;
  }
}

/** SVG path of a node's outline, in its own box (0,0)–(w,h). */
export function shapePath(shape: string, w: number, h: number, official = false): string {
  if (official) {
    const p = officialShapePath(shape, w, h);
    if (p) return p;
  }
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

/** Orthogonal path through `points`, its bends rounded by `radius` (0: square bends). */
export function edgePath(points: readonly Point[], radius = 6): string {
  if (points.length === 0) return "";
  const [first, ...rest] = points as [Point, ...Point[]];
  let d = `M${round(first.x)} ${round(first.y)}`;
  if (radius <= 0) return d + rest.map((p) => `L${round(p.x)} ${round(p.y)}`).join("");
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
  layoutOptions?: Record<string, string>;
  text: string;
  width: number;
  height: number;
  x?: number;
  y?: number;
}
interface ElkPort {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  layoutOptions?: Record<string, string>;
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
  ports?: ElkPort[];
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
  const official = d.style === "official";
  const sized = d.nodes.map((n) => {
    const lines = wrapLabel(n.label, official && n.shape === "decision" ? OFFICIAL_DECISION_CHARS : MAX_CHARS);
    const size = official ? officialNodeSize(n.shape, lines) : nodeSize(n.shape, lines);
    return { ...n, lines, ...size, x: 0, y: 0, hidden: hidden.get(n.id) ?? 0 } satisfies PlacedNode;
  });
  if ((d.lanes ?? []).length > 0) return { ...laneLayout(d, sized), official };
  if (d.kind === "input") return { ...chainLayout(d, sized), official };
  if (d.kind === "map") return { ...(await mapLayout(d, sized)), official };
  const ports = official ? officialPorts(d, sized) : null;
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
      // Official: keep the column hints (Yes straight down, No to the right),
      // and the way back up to a loop counts as the back edge, so a loop's body hangs below it.
      ...(official ? { "elk.layered.crossingMinimization.strategy": "INTERACTIVE", "elk.layered.cycleBreaking.strategy": "INTERACTIVE" } : {}),
      "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
      "elk.padding": `[top=${MARGIN},left=${MARGIN},bottom=${MARGIN},right=${MARGIN}]`,
    },
    children: sized.map((n) =>
      ports
        ? { id: n.id, width: n.w, height: n.h, ...(ports.hint.get(n.id) ?? {}), ports: ports.nodePorts.get(n.id) ?? [], layoutOptions: { "elk.portConstraints": "FIXED_POS" } }
        : { id: n.id, width: n.w, height: n.h },
    ),
    edges: d.edges.map((e, i) => ({
      id: `e${i}`,
      sources: [ports?.source[i] ?? e.from],
      targets: [ports?.target[i] ?? e.to],
      labels: e.label
        ? [
            {
              text: e.label,
              width: labelWidth(e.label),
              height: LINE_H,
              // Official: "Yes" / "No" sit right where the line leaves the decision.
              ...(official ? { layoutOptions: { "elk.edgeLabels.placement": "TAIL" } } : {}),
            },
          ]
        : [],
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
    official,
  };
}

/**
 * The app map (A-65): Start on the left, then the screens by how many moves they are away from it.
 * What makes the app move stands on the arrow between two screens. ELK gets every arrow pointing
 * to the right, so a way back runs straight back between its two screens instead of around the map.
 */
async function mapLayout(d: Diagram, nodes: PlacedNode[]): Promise<DiagramLayout> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  // What makes the app move is a text on the arrow, not one more box between the screens.
  for (const n of nodes) {
    if (n.shape !== "event") continue;
    n.shape = "move";
    n.lines = wrapLabel(n.label, 30);
    n.w = Math.max(...n.lines.map((l) => l.length)) * CHAR_W + 16;
    n.h = n.lines.length * LINE_H + 8;
  }
  const known = d.edges.filter((e) => byId.has(e.from) && byId.has(e.to));
  const outOf = (id: string): string[] => known.filter((e) => e.from === id).map((e) => e.to);
  // How far each box is from Start, then from "Any screen"; screens nothing leads to come last.
  const far = new Map<string, number>();
  const walk = (from: string, at: number): void => {
    far.set(from, at);
    for (const queue = [from]; queue.length > 0; ) {
      const id = queue.shift()!;
      for (const to of outOf(id)) {
        if (far.has(to)) continue;
        far.set(to, far.get(id)! + 1);
        queue.push(to);
      }
    }
  };
  for (const n of nodes) if (n.shape === "start") walk(n.id, 0);
  for (const n of nodes) if (n.shape === "note" && !far.has(n.id)) walk(n.id, 0);
  for (const n of nodes) if (n.shape === "screen" && !far.has(n.id)) walk(n.id, Math.max(1, ...far.values()) + 1);
  const order = new Map(nodes.map((n, i) => [n.id, i]));
  const after = (a: string, b: string): boolean => (far.get(a) ?? 0) - (far.get(b) ?? 0) > 0 || (far.get(a) === far.get(b) && order.get(a)! > order.get(b)!);
  /** Whether the arrow is a way back, or into another screen just as far: ELK sees it turned round. */
  const backs = new Set<string>();
  const turned = known.map((e) => {
    const event = byId.get(e.from)!.shape === "move" ? e.from : byId.get(e.to)!.shape === "move" ? e.to : null;
    if (!event) return after(e.from, e.to);
    const owner = known.find((x) => x.to === event)?.from ?? event;
    const targets = outOf(event).filter((t) => t !== owner);
    // The event stands on the side of its screen that most of its arrows go to.
    const back = targets.length > 0 && targets.every((t) => after(owner, t));
    if (back) backs.add(event);
    if (e.to === event) return back;
    return e.to === owner ? !back : after(owner, e.to);
  });
  // Top to bottom: the way on, the way back, and what works on any screen.
  const anywhere = new Set(nodes.filter((n) => n.shape === "note").flatMap((n) => [n.id, ...outOf(n.id)]));
  const rank = (n: PlacedNode): number => (n.shape === "start" ? -1 : anywhere.has(n.id) ? 1e6 : n.shape === "move" ? (backs.has(n.id) ? 2e5 : 1e5) : (far.get(n.id) ?? 0));
  const graph: ElkNode = {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "RIGHT",
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.spacing.nodeNode": "32",
      "elk.spacing.edgeNode": "20",
      "elk.layered.spacing.nodeNodeBetweenLayers": "56",
      "elk.layered.spacing.edgeNodeBetweenLayers": "24",
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
      "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
      "elk.layered.nodePlacement.favorStraightEdges": "true",
      "elk.padding": `[top=${MARGIN},left=${MARGIN},bottom=${MARGIN},right=${MARGIN}]`,
    },
    children: [...nodes].sort((a, b) => rank(a) - rank(b) || order.get(a.id)! - order.get(b.id)!).map((n) => ({
      id: n.id,
      width: n.w,
      height: n.h,
      ...(n.shape === "start" || n.shape === "note" ? { layoutOptions: { "elk.layered.layering.layerConstraint": "FIRST" } } : {}),
    })),
    edges: known.map((e, i) => ({ id: `e${i}`, sources: [turned[i] ? e.to : e.from], targets: [turned[i] ? e.from : e.to], labels: [] })),
  };
  const out = await (await loadElk()).layout(graph);
  for (const c of out.children ?? []) {
    const n = byId.get(c.id);
    if (n) [n.x, n.y] = [c.x ?? 0, c.y ?? 0];
  }
  const edges = known.map((e, i): PlacedEdge => {
    const s = out.edges?.find((x) => x.id === `e${i}`)?.sections?.[0];
    const points = s ? [s.startPoint, ...(s.bendPoints ?? []), s.endPoint] : [];
    return { from: e.from, to: e.to, label: null, dashed: e.style === "dashed", points: turned[i] ? points.reverse() : points, labelAt: null, plain: byId.get(e.to)!.shape === "move" };
  });
  return { width: out.width ?? 0, height: out.height ?? 0, nodes, edges, lanes: [], gutter: 0 };
}

/** Edge labels that leave a decision (or a loop) by its side corner in the official style. */
const SIDE_EXITS = listTexts(["No", "No more items"] as const);
const leavesSideways = (e: { readonly label?: string | null }): boolean => SIDE_EXITS.some((l) => tr(l) === e.label);

/**
 * Fixed ports for the official style. Every box gets an entry at the middle of its top side and
 * an exit at the middle of its bottom side; a "No" line leaves by the right corner, and a line
 * that goes back up to a loop enters it from the left, so it never crosses the way in. Left to
 * right diagrams turn all of this a quarter.
 */
function officialPorts(
  d: Diagram,
  nodes: readonly PlacedNode[],
): { nodePorts: Map<string, ElkPort[]>; source: string[]; target: string[]; hint: Map<string, { x: number; y: number }> } {
  const down = d.direction !== "LR";
  const order = new Map(nodes.map((n, i) => [n.id, i]));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const nodePorts = new Map<string, ElkPort[]>();
  const add = (n: PlacedNode, kind: "in" | "out" | "side" | "back"): string => {
    const id = `${n.id}::${kind}`;
    const list = nodePorts.get(n.id) ?? [];
    if (!list.some((p) => p.id === id)) {
      const at = {
        in: down ? { x: n.w / 2, y: 0, side: "NORTH" } : { x: 0, y: n.h / 2, side: "WEST" },
        out: down ? { x: n.w / 2, y: n.h, side: "SOUTH" } : { x: n.w, y: n.h / 2, side: "EAST" },
        side: down ? { x: n.w, y: n.h / 2, side: "EAST" } : { x: n.w / 2, y: n.h, side: "SOUTH" },
        back: down ? { x: 0, y: n.h / 2, side: "WEST" } : { x: n.w / 2, y: 0, side: "NORTH" },
      }[kind];
      list.push({ id, x: at.x, y: at.y, width: 0, height: 0, layoutOptions: { "elk.port.side": at.side } });
      nodePorts.set(n.id, list);
    }
    return id;
  };
  // Position hints: a "No" branch goes one column right of its question, everything else stays
  // in its column; the first path that reaches a box decides its column. ELK's interactive
  // crossing minimisation keeps that order, so a "No" line never has to cross back left.
  // Rows: the longest path along forward lines, so a shared box (End) comes after every way in.
  const isBack = (e: { from: string; to: string }) => byId.get(e.to)?.shape === "loop" && (order.get(e.from) ?? 0) > (order.get(e.to) ?? 0);
  const column = new Map<string, number>();
  const depth = new Map<string, number>(nodes.map((n) => [n.id, 0]));
  const first = nodes[0];
  if (first) column.set(first.id, 0);
  const queue = first ? [first.id] : [];
  while (queue.length > 0) {
    const id = queue.shift()!;
    for (const e of d.edges) {
      if (e.from !== id || column.has(e.to) || isBack(e)) continue;
      column.set(e.to, (column.get(id) ?? 0) + (leavesSideways(e) ? 1 : 0));
      queue.push(e.to);
    }
  }
  const forward = d.edges.filter((e) => !isBack(e) && byId.has(e.from) && byId.has(e.to));
  for (let round = 0; round < nodes.length; round++) {
    let changed = false;
    for (const e of forward) {
      const r = (depth.get(e.from) ?? 0) + 1;
      if (r > (depth.get(e.to) ?? 0)) {
        depth.set(e.to, r);
        changed = true;
      }
    }
    if (!changed) break;
  }
  const hint = new Map<string, { x: number; y: number }>();
  for (const n of nodes) {
    const c = column.get(n.id) ?? 0;
    const r = depth.get(n.id) ?? 0;
    hint.set(n.id, down ? { x: c * 400, y: r * 100 } : { x: r * 400, y: c * 100 });
  }
  const source: string[] = [];
  const target: string[] = [];
  for (const e of d.edges) {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (!a || !b) {
      source.push(e.from);
      target.push(e.to);
      continue;
    }
    source.push(add(a, leavesSideways(e) ? "side" : "out"));
    target.push(add(b, isBack(e) ? "back" : "in"));
  }
  return { nodePorts, source, target, hint };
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

/** Colours of the exported SVG in the official style: black on white. */
const OFFICIAL_EXPORT = { line: "#000000", text: "#000000", fill: "#ffffff" };

/** A standalone SVG file of a laid-out diagram, for export and docs. */
export function diagramSvg(l: DiagramLayout, title: string): string {
  const official = !!l.official;
  const line = official ? OFFICIAL_EXPORT.line : EXPORT.line;
  const out: string[] = [];
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(l.width)}" height="${Math.ceil(l.height)}" viewBox="0 0 ${Math.ceil(l.width)} ${Math.ceil(l.height)}" font-family="Inter, 'Segoe UI', system-ui, sans-serif" font-size="12">`,
    `<title>${xml(title)}</title>`,
    `<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" fill="${line}"/></marker></defs>`,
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
    out.push(`<path d="${edgePath(e.points, official ? 0 : 6)}" fill="none" stroke="${line}" stroke-width="${official ? 1.2 : 1.4}"${e.dashed ? ' stroke-dasharray="5 4"' : ""}${e.plain ? "" : ' marker-end="url(#arrow)"'}/>`);
    if (e.labelAt && e.label) {
      const { x, y, w, h } = e.labelAt;
      out.push(
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="3" fill="${EXPORT.bg}" opacity="0.92"/>`,
        official
          ? `<text x="${x + w / 2}" y="${y + h - 4}" text-anchor="middle" fill="${OFFICIAL_EXPORT.text}" font-size="11" font-weight="600">${xml(e.label)}</text>`
          : `<text x="${x + w / 2}" y="${y + h - 4}" text-anchor="middle" fill="${EXPORT.muted}" font-size="11">${xml(e.label)}</text>`,
      );
    }
  }
  for (const n of l.nodes) {
    const fill = official ? OFFICIAL_EXPORT.fill : (EXPORT.fill[n.shape] ?? EXPORT.fill["action"]);
    out.push(`<g transform="translate(${round(n.x)} ${round(n.y)})">`);
    out.push(`<path d="${shapePath(n.shape, n.w, n.h, official)}" fill="${n.shape === "move" ? EXPORT.bg : fill}" stroke="${n.shape === "move" ? "none" : line}" stroke-width="1.2"/>`);
    out.push(...labelSvg(n, official).map((t) => `<text x="${t.x}" y="${t.y}" text-anchor="middle" fill="${official ? OFFICIAL_EXPORT.text : EXPORT.text}">${xml(t.text)}</text>`));
    if (n.hidden > 0) out.push(`<text x="${n.w - 6}" y="-4" text-anchor="end" fill="${EXPORT.muted}" font-size="10">${xml(tr("+{1} folded", n.hidden))}</text>`);
    out.push(`</g>`);
  }
  out.push(`</svg>`);
  return out.join("\n") + "\n";
}

/** Positions of a node's label lines, centred in its box (the screen shape has a title bar). */
export function labelSvg(n: Pick<PlacedNode, "lines" | "w" | "h" | "shape">, official = false): { x: number; y: number; text: string }[] {
  const top = n.shape === "screen" ? 6 : 0;
  // The official off-page connector keeps its label above the point.
  const bottom = official && n.shape === "goto" ? Math.min(14, n.h / 3) : 0;
  const start = top + (n.h - top - bottom - n.lines.length * LINE_H) / 2 + LINE_H - 4;
  return n.lines.map((text, i) => ({ x: round(n.w / 2), y: round(start + i * LINE_H), text }));
}
