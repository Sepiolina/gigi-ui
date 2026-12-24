import type { Diagram, DiagnosticView } from "@gembarq/ir-types/edit";
import { describe, expect, it } from "vitest";
import { LocalEngineClient } from "../engine/client.js";
import { loadWasm, readRepoFile, wasmAvailable } from "../test-utils.js";
import { diagramSvg, edgePath, groupSizes, layoutDiagram, problemsByNode, wrapLabel } from "./diagram-layout.js";

const flow: Diagram = {
  id: "event:x",
  kind: "event",
  title: "Login · When sign_in is pressed",
  direction: "TB",
  nodes: [
    { id: "n0", label: "When sign_in is pressed", shape: "event", span: { from: 0, to: 100 } },
    { id: "n1", label: "Call Mes.login and check the result", shape: "decision", span: { from: 10, to: 90 } },
    { id: "n2", label: "Go to ShopFloor", shape: "goto", group: "n1", span: { from: 20, to: 40 } },
    { id: "n3", label: "Play the Fail sound", shape: "action", group: "n1", span: { from: 50, to: 70 } },
    { id: "n4", label: "Done", shape: "end" },
  ],
  edges: [
    { from: "n0", to: "n1", style: "solid" },
    { from: "n1", to: "n2", label: "Ok(s)", style: "solid" },
    { from: "n1", to: "n3", label: "Err(e)", style: "solid" },
    { from: "n3", to: "n4", style: "solid" },
  ],
  lanes: [],
};

describe("diagram layout (A-35)", () => {
  it("wraps labels by words and cuts long words", () => {
    expect(wrapLabel("Set global operator_id to s.operator_id", 20)).toEqual(["Set global", "operator_id to", "s.operator_id"]);
    expect(wrapLabel("a".repeat(25), 10)).toEqual(["aaaaaaaaa-", "aaaaaaaaa-", "aaaaaaa"]);
    expect(wrapLabel("")).toEqual([""]);
  });

  it("counts the nodes inside each group", () => {
    expect(groupSizes(flow)).toEqual(new Map([["n1", 2]]));
  });

  it("marks the innermost node holding a problem", () => {
    const diag = (from: number, severity: string): DiagnosticView => ({ id: `d${from}`, code: "E1", message: "x", severity, span: { from, to: from + 1 } });
    const p = problemsByNode(flow.nodes, [diag(25, "error"), diag(55, "warning"), diag(95, "warning")]);
    expect(p).toEqual(
      new Map([
        ["n2", "error"],
        ["n3", "warning"],
        ["n0", "warning"],
      ]),
    );
  });

  it("lays out top to bottom without overlaps and routes every edge", async () => {
    const l = await layoutDiagram(flow, new Map([["n1", 2]]));
    expect(l.nodes).toHaveLength(5);
    const byId = new Map(l.nodes.map((n) => [n.id, n]));
    expect(byId.get("n1")!.y).toBeGreaterThan(byId.get("n0")!.y);
    expect(byId.get("n1")!.hidden).toBe(2);
    for (const a of l.nodes)
      for (const b of l.nodes) {
        if (a === b) continue;
        const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
        expect(apart, `${a.id} overlaps ${b.id}`).toBe(true);
      }
    expect(l.edges.every((e) => e.points.length >= 2)).toBe(true);
    expect(l.edges.find((e) => e.label === "Ok(s)")?.labelAt).not.toBeNull();
    const svg = diagramSvg(l, flow.title);
    expect(svg).toContain("<svg");
    expect(svg).toContain("Call Mes.login and");
    expect(svg).toContain("+2 folded");
    expect(svg).toContain("Login · When sign_in is pressed");
  });

  it("puts swimlane boxes in their lane bands", async () => {
    const lanes: Diagram = {
      id: "lanes:Login",
      kind: "lanes",
      title: "Who does what on Login",
      direction: "LR",
      nodes: [
        { id: "a", label: "When sign_in is pressed", shape: "event", lane: "operator" },
        { id: "b", label: "on login", shape: "action", lane: "screen" },
        { id: "c", label: "POST /auth/operator (login)", shape: "call", lane: "api:Mes" },
        { id: "d", label: "Go to ShopFloor", shape: "goto", lane: "screen" },
      ],
      edges: [
        { from: "a", to: "b", style: "solid" },
        { from: "b", to: "c", style: "solid" },
        { from: "c", to: "b", label: "answer", style: "dashed" },
        { from: "b", to: "d", style: "solid" },
      ],
      lanes: [
        { id: "operator", label: "Operator" },
        { id: "devices", label: "Devices and timers" },
        { id: "screen", label: "Screen (Login)" },
        { id: "api:Mes", label: "Mes API" },
      ],
    };
    const l = await layoutDiagram(lanes);
    expect(l.lanes.map((x) => x.id)).toEqual(["operator", "screen", "api:Mes"]);
    for (const n of l.nodes) {
      const band = l.lanes.find((x) => x.id === n.lane)!;
      expect(n.y).toBeGreaterThanOrEqual(band.y);
      expect(n.y + n.h).toBeLessThanOrEqual(band.y + band.h);
      expect(n.x).toBeGreaterThanOrEqual(l.gutter);
    }
    expect(l.edges).toHaveLength(4);
  });

  it("rounds corners of edge paths", () => {
    expect(edgePath([{ x: 0, y: 0 }, { x: 0, y: 20 }, { x: 20, y: 20 }])).toBe("M0 0L0 14Q0 20 6 20L20 20");
  });
});

/** An official event flowchart (A-37): a loop, a question inside it, and an end. */
const official: Diagram = {
  id: "event:y",
  kind: "event",
  title: "Line · When scan is pressed",
  direction: "TB",
  style: "official",
  nodes: [
    { id: "s", label: "When scan is pressed", shape: "start" },
    { id: "q", label: "Is the badge empty?", shape: "decision" },
    { id: "l", label: "For each part in parts", shape: "loop" },
    { id: "c", label: "Is the part rejected?", shape: "decision" },
    { id: "a", label: "Play the Fail sound", shape: "action" },
    { id: "e", label: "End", shape: "end" },
  ],
  edges: [
    { from: "s", to: "q", style: "solid" },
    { from: "q", to: "l", label: "Yes", style: "solid" },
    { from: "q", to: "e", label: "No", style: "solid" },
    { from: "l", to: "c", label: "Each item", style: "solid" },
    { from: "c", to: "a", label: "Yes", style: "solid" },
    { from: "c", to: "l", label: "No", style: "solid" },
    { from: "a", to: "l", label: "Next item", style: "solid" },
    { from: "l", to: "e", label: "No more items", style: "solid" },
  ],
  lanes: [],
};

describe("official diagram style (A-37)", () => {
  it("sends Yes out of the bottom corner and No out of the right corner", async () => {
    const l = await layoutDiagram(official);
    expect(l.official).toBe(true);
    const node = new Map(l.nodes.map((n) => [n.id, n]));
    const near = (a: number, b: number) => Math.abs(a - b) < 0.6;
    for (const e of l.edges) {
      const a = node.get(e.from)!;
      const b = node.get(e.to)!;
      const start = e.points[0]!;
      const end = e.points[e.points.length - 1]!;
      if (e.label === "No" || e.label === "No more items") {
        // The right corner.
        expect(near(start.x, a.x + a.w) && near(start.y, a.y + a.h / 2), `${e.from}→${e.to} starts at ${JSON.stringify(start)}`).toBe(true);
      } else {
        // The middle of the bottom side (a diamond's bottom corner).
        expect(near(start.x, a.x + a.w / 2) && near(start.y, a.y + a.h), `${e.from}→${e.to} starts at ${JSON.stringify(start)}`).toBe(true);
      }
      const back = b.shape === "loop" && l.nodes.indexOf(a) > l.nodes.indexOf(b);
      if (back) expect(near(end.x, b.x) && near(end.y, b.y + b.h / 2)).toBe(true);
      else expect(near(end.x, b.x + b.w / 2) && near(end.y, b.y), `${e.from}→${e.to} ends at ${JSON.stringify(end)}`).toBe(true);
      // Square bends only.
      for (let i = 1; i < e.points.length; i++) {
        const p = e.points[i - 1]!;
        const q = e.points[i]!;
        expect(near(p.x, q.x) || near(p.y, q.y)).toBe(true);
      }
    }
  });

  it("draws true diamonds and exports black on white", async () => {
    const l = await layoutDiagram(official);
    const q = l.nodes.find((n) => n.id === "q")!;
    expect(q.lines.every((line) => line.length <= 18)).toBe(true);
    const svg = diagramSvg(l, "Line");
    expect(svg).toContain(`M${q.w / 2} 0L${q.w} ${q.h / 2}L${q.w / 2} ${q.h}L0 ${q.h / 2}Z`);
    expect(svg).toContain('stroke="#000000"');
    expect(svg).not.toContain("Q");
    expect(svg).toContain(">Yes</text>");
  });
});

describe.runIf(wasmAvailable)("the app map (A-65)", () => {
  it("starts at Start on the left, in both styles, and every step on goes to the right", async () => {
    for (const ex of ["mes_station_rest", "rest_orders", "guided_entry", "tool_batch_processor"]) {
      const c = new LocalEngineClient(loadWasm());
      const uri = `file:///${ex}.gembarq`;
      await c.open(uri, readRepoFile(`examples/${ex}.gembarq`));
      for (const style of ["modern", "official"] as const) {
        const l = await layoutDiagram((await c.diagram(uri, "map", [], style))!);
        const start = l.nodes.find((n) => n.shape === "start")!;
        const screens = l.nodes.filter((n) => n.shape === "screen");
        const to = l.edges.find((e) => e.from === start.id)!.to;
        const first = screens.find((n) => n.id === to)!;
        expect(start.x + start.w, `${ex} ${style}`).toBeLessThan(first.x);
        for (const n of screens) if (n !== first) expect(n.x, `${ex} ${style}: ${n.label}`).toBeGreaterThan(first.x + first.w);
        // Every arrow still starts at one box and ends at the other, also the ones that go back.
        const by = new Map(l.nodes.map((n) => [n.id, n]));
        for (const e of l.edges) {
          for (const [p, n] of [[e.points[0]!, by.get(e.from)!], [e.points.at(-1)!, by.get(e.to)!]] as const) {
            expect(p.x >= n.x - 1 && p.x <= n.x + n.w + 1 && p.y >= n.y - 1 && p.y <= n.y + n.h + 1, `${ex} ${style}: ${e.from} → ${e.to}`).toBe(true);
          }
        }
        // What moves the app on is a text, so nothing of the map folds.
        expect(l.nodes.some((n) => n.shape === "event")).toBe(false);
        expect(groupSizes((await c.diagram(uri, "map", [], style))!).size).toBe(0);
      }
    }
  });
});

describe.runIf(wasmAvailable)("official flowcharts of the examples (A-37)", () => {
  it("never send a No branch back to the left, except up to a loop", async () => {
    for (const ex of ["mes_station_rest", "tool_batch_processor", "guided_entry"]) {
      const c = new LocalEngineClient(loadWasm());
      const uri = `file:///${ex}.gembarq`;
      await c.open(uri, readRepoFile(`examples/${ex}.gembarq`));
      for (const r of (await c.diagramIndex(uri))!.filter((x) => x.id.startsWith("event:"))) {
        const l = await layoutDiagram((await c.diagram(uri, r.id, [], "official"))!);
        const by = new Map(l.nodes.map((n) => [n.id, n]));
        for (const e of l.edges.filter((x) => x.label === "No")) {
          const a = by.get(e.from)!;
          const b = by.get(e.to)!;
          if (b.shape === "loop") continue;
          expect(b.x + b.w / 2, `${ex}: ${r.title}: ${a.label} → ${b.label}`).toBeGreaterThanOrEqual(a.x + a.w / 2 - 1);
        }
      }
    }
  });
});
