import { describe, expect, it } from "vitest";
import { LocalEngineClient } from "../engine/client.js";
import { loadWasm, readRepoFile, wasmAvailable } from "../test-utils.js";
import { behaviorKinds, behaviorPropRows, isIdentifier, widgetPropRows, writableByOptions } from "./inspector.js";
import { ancestorKeys, buildOutline, indexView, selectionAt } from "./outline.js";

describe("inspector model", () => {
  it("lists written props first, then descriptor props", () => {
    const rows = widgetPropRows({
      kind: "Button",
      id: "run",
      node: { path: "station:A/layout/#run", version: 0 },
      span: { from: 0, to: 1 },
      children: [],
      props: [{ name: "text", exprSrc: '"Go"', span: { from: 0, to: 1 } }, { name: "bogus", exprSrc: "1", span: { from: 0, to: 1 } }],
    });
    expect(rows[0]).toMatchObject({ name: "text", exprSrc: '"Go"', unknown: false });
    expect(rows[1]).toMatchObject({ name: "bogus", unknown: true });
    expect(rows.slice(2).every((r) => r.exprSrc === null)).toBe(true);
    expect(rows.some((r) => r.name === "span")).toBe(true);
  });

  it("knows behavior props and scopes", () => {
    const rows = behaviorPropRows({
      kind: "Timer",
      name: "t",
      node: { path: "behaviors/t", version: 0 },
      span: { from: 0, to: 1 },
      props: [],
    });
    expect(rows.length).toBeGreaterThan(0);
    expect(behaviorKinds("app")).toContain("KeyInput");
    expect(isIdentifier("scan_count")).toBe(true);
    expect(isIdentifier("2x")).toBe(false);
  });
});

describe.runIf(wasmAvailable)("outline of Reference App 1", () => {
  it("builds the project tree and maps cursor paths to selections", async () => {
    const client = new LocalEngineClient(loadWasm());
    const snap = await client.open("file:///a.gembarq", readRepoFile("examples/mes_station_rest.gembarq"));
    const outline = buildOutline(snap.view);
    expect(outline.map((i) => i.label)).toEqual(
      expect.arrayContaining(['app "MES Station (REST)"', "Global state", "Stations"]),
    );
    const index = indexView(snap.view);
    const hit = selectionAt(index, "station:Login/layout/#sign_in/0");
    expect(hit?.selection.kind).toBe("widget");
    expect(hit?.path).toBe("station:Login/layout/#sign_in");
    expect(selectionAt(index, "station:ShopFloor/events/0/body/1")?.selection.kind).toBe("event");
    expect(ancestorKeys(outline, "station:Login/layout/#sign_in")).toEqual(
      expect.arrayContaining(["group:stations", "station:Login", "group:Login/layout"]),
    );
    expect(writableByOptions(snap.view)).toEqual(["@app", "Login", "ShopFloor"]);
  });
});
