import type { StmtView, ViewModel } from "@gembarq/ir-types/edit";
import { describe, expect, it } from "vitest";
import { LocalEngineClient } from "../engine/client.js";
import { loadWasm, readRepoFile, wasmAvailable } from "../test-utils.js";
import { armBody, binders, copyable, openAnswers, sentValues, withAnswer, withSteps } from "./answers.js";

const URI = "file:///a.gembarq";

async function open(name: string) {
  const c = new LocalEngineClient(loadWasm());
  const text = readRepoFile(`examples/${name}.gembarq`);
  const snap = await c.open(URI, text);
  return { c, text, snap };
}

/** Every `match` of a screen, in text order. */
function matches(view: ViewModel, station: string): StmtView[] {
  const out: StmtView[] = [];
  const walk = (body: readonly StmtView[]): void => {
    for (const s of body) {
      if (s.kind === "match") out.push(s);
      for (const b of [...(s.branches ?? []), ...(s.arms ?? [])]) walk(b.body);
      walk(s.body ?? []);
    }
  };
  for (const e of view.stations.find((s) => s.name === station)!.events) walk(e.body);
  return out;
}

describe("names in a pattern", () => {
  it("finds what a row may use", () => {
    expect(binders("Err(Status(409, msg))")).toEqual(["msg"]);
    expect(binders("Err(_)")).toEqual([]);
    expect(binders('"ok" | true')).toEqual([]);
  });
});

describe.runIf(wasmAvailable)("answers of a question (A-50)", () => {
  it("says what is sent", async () => {
    const { snap } = await open("mes_station_rest");
    const st = snap.view.stations.find((s) => s.name === "ShopFloor")!;
    const sent = matches(snap.view, "ShopFloor").map((m) => sentValues(m.head ?? "", snap.view, st)?.map((v) => `${v.name}: ${v.value}`));
    expect(sent).toContainEqual(["line: line", "limit: 50"]);
    expect(sent).toContainEqual(["serial: code", "operator id: op", "line id: line"]);
    expect(sentValues("match local.mode", snap.view, st)).toBeNull();
  });

  it("offers the answers without a row, in words", async () => {
    const { snap } = await open("mes_station_rest");
    const st = snap.view.stations.find((s) => s.name === "ShopFloor")!;
    const scan = matches(snap.view, "ShopFloor").find((m) => m.head?.includes("Mes.scan"))!;
    const labels = openAnswers(scan.head!, scan.arms!, snap.view, st).map((a) => a.label);
    expect(labels).toContain("If there is no connection");
    expect(labels).not.toContain("If it took too long");
    expect(labels).not.toContain("If the server says 409 (already there)");
    expect(labels).not.toContain("If it worked");
    expect(labels).not.toContain("For any other problem");
    expect(openAnswers(scan.head!, [], snap.view, st).map((a) => a.label)).toEqual(expect.arrayContaining(["If it worked", "For any other problem"]));
    // Files have their own problems.
    const tool = await open("tool_batch_processor");
    const [ts, save] = tool.snap.view.stations.flatMap((s) => matches(tool.snap.view, s.name).filter((m) => m.head?.includes("save_as")).map((m) => [s, m] as const))[0]!;
    expect(openAnswers(save.head!, save.arms!, tool.snap.view, ts).map((a) => a.label)).toContain("If the file is too large");
  });

  it("puts every new answer where it is reached, and the app still compiles", async () => {
    const { c, snap, text } = await open("mes_station_rest");
    const st = snap.view.stations.find((s) => s.name === "ShopFloor")!;
    const scan = matches(snap.view, "ShopFloor").find((m) => m.head?.includes("Mes.scan"))!;
    for (const a of openAnswers(scan.head!, scan.arms!, snap.view, st)) {
      const from = copyable(text, scan.arms!, a.pattern)[0]!;
      const next = withAnswer(text, scan, a.pattern, armBody(text, from));
      const res = await c.applyCommand(URI, snap.version, { kind: "replace_stmt", node: scan.node, stmtSrc: next.src });
      if (!("snapshot" in res)) throw new Error(`${a.pattern}: ${res.message}`);
      expect(res.snapshot.diagnostics.filter((d) => d.severity === "error" || d.code === "W3002"), a.pattern).toEqual([]);
      const arms = matches(res.snapshot.view, "ShopFloor").find((m) => m.head?.includes("Mes.scan"))!.arms!;
      expect(arms[next.index]!.condSrc).toBe(a.pattern);
      expect(arms[next.index]!.body).toHaveLength(from.body.length);
      await c.close(URI);
      snap.version = (await c.open(URI, text)).version;
    }
  });

  it("copies steps only where their names exist", async () => {
    const { c, snap, text } = await open("mes_station_rest");
    const login = matches(snap.view, "Login")[0]!;
    const [, unknown, rest] = login.arms!;
    // Err(e) shows e.message: a 401 row has no `e`.
    expect(copyable(text, login.arms!, "Err(Timeout)").map((a) => a.condSrc)).toEqual([unknown!.condSrc]);
    const res = await c.applyCommand(URI, snap.version, { kind: "replace_stmt", node: login.node, stmtSrc: withSteps(text, login, rest!, armBody(text, unknown!)) });
    if (!("snapshot" in res)) throw new Error(res.message);
    const arms = matches(res.snapshot.view, "Login")[0]!.arms!;
    expect(arms).toHaveLength(3);
    expect(arms[2]!.body.map((s) => s.src)).toEqual(arms[1]!.body.map((s) => s.src));
  });
});
