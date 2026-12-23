import type { IrApp } from "@gembarq/ir-types";
import { MockHost } from "@gembarq/mock-sim";
import { GembarqRuntime } from "@gembarq/runtime-core";
import { fireEvent, render, screen } from "@testing-library/svelte";
import { expect, it } from "vitest";
import { GembarqApp } from "./components/index.js";

const src: [number, number] = [0, 0];
const text = (value: string) => ({ op: "string", value });
const local = (slot: number) => ({ op: "local", slot });
const rate = { op: "bin_op", operator: "/", numeric: "int", lhs: local(0), rhs: local(1) };
const w = (id: number, props: Record<string, unknown>) => ({ id, kind: "Text", name: null, props, binds: {}, children: [], src });

const ir = {
  ir_version: 1,
  app: { name: "Rate", version: "0.1.0", lang: 1, theme: "midnight", start_station: 0 },
  requires: { behaviors: [], host_capabilities: [] },
  config: [], types: [], enums: [], globals: [], apis: [],
  app_scope: { behaviors: [], handlers: [] },
  stations: [{
    id: 0, name: "Main", title: null, behaviors: [], handlers: [],
    locals: [
      { slot: 0, name: "good", ty: { kind: "int" }, init: { op: "int", value: 5 } },
      { slot: 1, name: "total", ty: { kind: "int" }, init: { op: "int", value: 0 } },
    ],
    layout: [
      w(0, { text: text("Above") }),
      w(1, { text: { op: "interp", parts: [{ part: "lit", text: "Rate: " }, { part: "expr", expr: rate }, { part: "lit", text: "%" }] } }),
      w(2, { text: text("Hidden or not"), visible: { op: "bin_op", operator: ">", numeric: null, lhs: rate, rhs: { op: "int", value: 1 } } }),
      w(3, { text: text("Below") }),
    ],
  }],
  source_map: { file: "rate.gembarq" },
} as unknown as IrApp;

it("a value that cannot be worked out leaves the rest of the screen alone", async () => {
  const host = new MockHost();
  const rt = new GembarqRuntime({ ir, host });
  rt.start();
  render(GembarqApp, { props: { runtime: rt } });
  expect(screen.getByText("Above")).toBeTruthy();
  expect(screen.getByText("Below")).toBeTruthy();
  expect(screen.getByText("Rate: –%")).toBeTruthy();
  rt.writeTwoWayBind({ scope: "local", slot: 1, fields: [] }, 2);
  expect(await screen.findByText("Rate: 2%")).toBeTruthy();
  rt.dispose();
});

it("cells follow the values of the screen, and a title sits above its numbers", async () => {
  const cell = {
    op: "bin_op", operator: "+", numeric: null,
    lhs: { op: "field", base: { op: "row" }, field: "serial" },
    rhs: { op: "interp", parts: [{ part: "lit", text: " of " }, { part: "expr", expr: local(0) }] },
  };
  const col = (id: number, props: Record<string, unknown>) => ({ ...w(id, props), kind: "Column" });
  const app = structuredClone(ir) as unknown as { stations: Array<{ locals: unknown[]; layout: unknown[] }> };
  app.stations[0]!.locals.push({
    slot: 2, name: "parts", ty: { kind: "list", item: { kind: "string" } },
    init: { op: "list", items: [{ op: "record", fields: { serial: text("SN-1") } }] },
  });
  app.stations[0]!.layout = [
    { ...w(5, { rows: local(2) }), kind: "DataTable", children: [col(6, { title: { op: "interp", parts: [{ part: "lit", text: "Of " }, { part: "expr", expr: local(0) }] }, value: cell, align: text("right") })] },
    { ...w(7, { rows: local(2), text: cell }), kind: "LogView" },
  ];
  const rt = new GembarqRuntime({ ir: app as unknown as IrApp, host: new MockHost() });
  rt.start();
  render(GembarqApp, { props: { runtime: rt } });
  expect(screen.getAllByText("SN-1 of 5")).toHaveLength(2);
  expect(screen.getByText("Of 5").getAttribute("style")).toContain("text-align: right");
  rt.writeTwoWayBind({ scope: "local", slot: 0, fields: [] }, 6);
  expect(await screen.findByText("Of 6")).toBeTruthy();
  expect(screen.getAllByText("SN-1 of 6")).toHaveLength(2);
  rt.dispose();
});

it("a tab stays open when its title changes", async () => {
  const tab = (id: number, title: unknown, inside: string) => ({
    ...w(id, { title }), kind: "Tab", children: [w(id + 10, { text: text(inside) })],
  });
  const count = { op: "interp", parts: [{ part: "lit", text: "Open " }, { part: "expr", expr: local(0) }] };
  const app = structuredClone(ir) as unknown as { stations: Array<{ layout: unknown[] }> };
  app.stations[0]!.layout = [
    { ...w(1, {}), kind: "Tabs", children: [tab(2, text("All"), "Everything"), tab(3, count, "Only open ones")] },
  ];
  const rt = new GembarqRuntime({ ir: app as unknown as IrApp, host: new MockHost() });
  rt.start();
  render(GembarqApp, { props: { runtime: rt } });
  expect(screen.getByText("Everything")).toBeTruthy();
  await fireEvent.click(screen.getByRole("tab", { name: "Open 5" }));
  expect(screen.getByText("Only open ones")).toBeTruthy();
  rt.writeTwoWayBind({ scope: "local", slot: 0, fields: [] }, 6);
  expect((await screen.findByRole("tab", { name: "Open 6" })).getAttribute("aria-selected")).toBe("true");
  expect(screen.getByText("Only open ones")).toBeTruthy();
  rt.dispose();
});
