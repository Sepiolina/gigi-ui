import type { Diagram, DiagnosticView } from "@gembarq/ir-types/edit";
import { describe, expect, it } from "vitest";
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
