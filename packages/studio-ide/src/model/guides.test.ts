import { beforeEach, describe, expect, it, vi } from "vitest";
import { LocalEngineClient } from "../engine/client.js";
import { loadWasm, memoryStorage, readRepoFile, wasmAvailable } from "../test-utils.js";
import { GUIDES, currentStep, guideById, loadTicked, saveTicked, stepsDone, type GuideContext } from "./guides.js";

const empty: GuideContext = {
  view: null,
  hasDoc: false,
  saved: false,
  errors: 0,
  visited: new Set(),
  mocks: null,
  keys: 0,
  trustSaved: false,
  published: false,
};

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  return () => vi.unstubAllGlobals();
});

describe("guides (A-34)", () => {
  it("have unique ids and something to do in every step", () => {
    expect(new Set(GUIDES.map((g) => g.id)).size).toBe(GUIDES.length);
    for (const g of GUIDES) {
      expect(new Set(g.steps.map((s) => s.id)).size).toBe(g.steps.length);
      for (const s of g.steps) expect(s.body.length).toBeGreaterThan(0);
    }
    expect(guideById("sign_publish")?.title).toMatch(/PCs/);
  });

  it("tick off signing steps from what Studio knows", () => {
    const g = guideById("sign_publish")!;
    expect(stepsDone(g, empty, new Set())).toEqual([false, false, false, false, false, false, false]);
    const ctx = { ...empty, hasDoc: true, keys: 1, trustSaved: true, published: true };
    expect(stepsDone(g, ctx, new Set(["station", "logs", "window"]))).toEqual([true, true, true, true, true, true, true]);
    expect(currentStep([true, false, true])).toBe(1);
    expect(currentStep([true, true])).toBe(1);
  });

  it("keeps hand-ticked steps per guide", () => {
    saveTicked("first_station", new Set(["project", "save"]));
    expect([...loadTicked("first_station")].sort()).toEqual(["project", "save"]);
    expect(loadTicked("mock_api").size).toBe(0);
    saveTicked("first_station", new Set());
    expect(localStorage.getItem("gembarq.studio.guide:first_station")).toBeNull();
    localStorage.setItem("gembarq.studio.guide:x", "{bad");
    expect(loadTicked("x").size).toBe(0);
  });

  it.runIf(wasmAvailable)("see endpoints, mocks and widgets in a real app", async () => {
    const engine = new LocalEngineClient(loadWasm());
    const snap = await engine.open("file:///mes.gembarq", readRepoFile("examples/mes_station_rest.gembarq"));
    const ctx: GuideContext = { ...empty, view: snap.view, hasDoc: true, mocks: readRepoFile("examples/mes_station_rest.mocks.json") };
    const first = stepsDone(guideById("first_station")!, ctx, new Set());
    expect(first.slice(0, 4)).toEqual([true, true, true, true]);
    const api = stepsDone(guideById("mock_api")!, ctx, new Set());
    expect(api[1]).toBe(true); // endpoints declared
    expect(api[3]).toBe(true); // every endpoint mocked
    expect(stepsDone(guideById("mock_api")!, { ...ctx, mocks: "{}" }, new Set())[3]).toBe(false);
  });
});
