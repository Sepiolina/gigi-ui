import { describe, expect, it } from "vitest";
import { LocalEngineClient } from "../engine/client.js";
import { newAppSource } from "./project.js";
import { loadWasm, readRepoFile, wasmAvailable } from "../test-utils.js";
import { appendTemplate, freeName, instantiate, SCREEN_TEMPLATES } from "./templates.js";

describe("screen templates (A-33)", () => {
  it("picks free names", () => {
    expect(freeName("Scan", new Set())).toBe("Scan");
    expect(freeName("Scan", new Set(["Scan", "Scan2"]))).toBe("Scan3");
  });

  it("appends after one blank line", () => {
    expect(appendTemplate("app x\n\n\n", "station Y {}\n")).toBe("app x\n\nstation Y {}\n");
  });
});

describe.runIf(wasmAvailable)("screen templates compile", () => {
  for (const base of [newAppSource("T"), readRepoFile("examples/mes_station_rest.gembarq")]) {
    it(`inserts each template twice without errors (${base.slice(0, 20)}…)`, async () => {
      const client = new LocalEngineClient(loadWasm());
      let text = base;
      let snap = await client.open("file:///t.gembarq", text);
      for (const t of [...SCREEN_TEMPLATES, ...SCREEN_TEMPLATES]) {
        const { source, station } = instantiate(t, snap.view);
        text = appendTemplate(text, source);
        snap = await client.open(`file:///t${text.length}.gembarq`, text);
        expect(snap.diagnostics.filter((d) => d.severity === "error").map((d) => `${d.code} ${d.message}`)).toEqual([]);
        expect(snap.view.stations.some((s) => s.name === station)).toBe(true);
      }
      expect(snap.view.stations.map((s) => s.name)).toEqual(expect.arrayContaining(["SignIn", "SignIn2", "Scan2", "Items2"]));
    });
  }
});
