import { beforeAll, describe, expect, it } from "vitest";
import type { StationView, StmtView, ViewModel } from "@gembarq/ir-types/edit";
import { LocalEngineClient } from "../engine/client.js";
import { loadWasm, readRepoFile, wasmAvailable } from "../test-utils.js";
import { alertCall, alertChoices, alertForm, openButtons } from "./alerts.js";
import { openAnswers, withAnswer } from "./answers.js";
import { actionChoices, describeAction, describeHead, describePattern } from "./catalog.js";
import { suggestIn } from "./complete.js";
import { isComplete, type Form } from "./forms.js";
import { actionLook } from "./look.js";

const line = (f: Form | null): string =>
  f ? f.parts.map((p) => (p.kind === "text" ? p.text : p.kind === "choice" ? `[${p.options.find((o) => o.src === p.src)?.label}]` : `<${p.src}>`)).join(" ") : "code";

/** Fills blanks one after another, as an author would. */
function fill(src: string, ...steps: [string, string][]): string {
  for (const [id, v] of steps) src = alertForm(src)!.with(id, v);
  return src;
}

const ASK = 'match await alert.ask("Scrap it?", "{n} parts, gone", ["Scrap it", "Keep it"], Tone.Warn) {\n  // red bin\n  "Keep it" => {\n    match local.x { "Scrap it" => stop _ => stop }\n  }\n  "Scrap it" => reset local.n\n}';

describe("popups in words (A-54)", () => {
  it("cuts a call into its pieces", () => {
    expect(alertCall(ASK)).toMatchObject({ lead: "match ", action: "ask", args: ['"Scrap it?"', '"{n} parts, gone"', '["Scrap it", "Keep it"]', "Tone.Warn"] });
    expect(alertCall('let who = await alert.unlock(\n  "A",\n  "b)",\n  codes,\n)')).toMatchObject({ lead: "let who = ", args: ['"A"', '"b)"', "codes"], rest: "" });
    expect(alertCall('toast.info("await alert.show(")')).toBeNull();
  });

  it("reads rows as sentences, with an icon of their own", () => {
    expect(describeAction('await alert.show("Done", "")')).toBe("Show the popup “Done”");
    expect(describeAction('await alert.hold("Wrong part", "", "OK")')).toBe("Alert “Wrong part” and wait until the button is held");
    expect(describeAction('let who = await alert.unlock("Leader", "", ["1"])')).toBe("Alert “Leader” and wait for a code, kept as “who”");
    const head = ASK.slice(0, ASK.indexOf(" {\n"));
    expect(describeHead(head, { apis: [] } as unknown as ViewModel)).toBe("Ask “Scrap it?”");
    expect(describePattern('"Keep it"', false, head)).toBe("If “Keep it” is pressed");
    expect(describePattern("_", false, head)).toBe("If any other button is pressed");
    expect(describePattern('"A"')).toBe('If it is "A"');
    expect(actionLook(ASK)).toEqual({ icon: "popup", tone: "message" });
    expect(actionLook('let w = await alert.unlock("a", "", codes)').icon).toBe("lock");
  });

  it("offers a row for each button without one", () => {
    const head = 'match await alert.ask("Q", "", ["A b", "A c", "D"])';
    const arms = [{ condSrc: '"A b"' }] as never;
    expect(openButtons(head, arms).map((b) => b.pattern)).toEqual(['"A c"', '"D"']);
    expect(openAnswers(head, arms, { apis: [], behaviors: [] } as unknown as ViewModel, null).map((a) => a.label)).toEqual(["If “A c” is pressed", "If “D” is pressed"]);
    expect(openButtons(head, [{ condSrc: "_" }] as never)).toEqual([]);
    const m = { span: { from: 0, to: 0 }, arms: [] as unknown[] };
    const text = `${head} {\n"A b" => stop\n_ => stop\n}`;
    m.span.to = text.length;
    m.arms = ['"A b"', "_"].map((p) => ({ condSrc: p, span: { from: text.lastIndexOf(`${p} =>`), to: text.lastIndexOf(`${p} =>`) + `${p} => stop`.length }, body: [] }));
    expect(withAnswer(text, m as never, '"A c"', "").src).toContain('"A b" => stop\n"A c" => {\n\n}\n_ => stop');
  });
});

describe("the popup form (A-54)", () => {
  it("switches how a popup closes and keeps its words", () => {
    const show = 'await alert.show("…", "")';
    expect(line(alertForm(show))).toBe('Show a popup that [closes with one press on OK] in [blue (information)] <…> <"">');
    const named = fill(show, ["title", '"Stop"'], ["message", '"Call {who}"']);
    expect(named).toBe('await alert.show("Stop", "Call {who}")');
    const hold = fill(named, ["action", "hold"]);
    expect(hold).toBe('await alert.hold("Stop", "Call {who}", "I have seen this")');
    expect(line(alertForm(hold))).toContain("[red (danger)]");
    expect(fill(hold, ["tone", "Tone.Warn"], ["action", "show"])).toBe('await alert.show("Stop", "Call {who}", Tone.Warn)');
    const code = fill(hold, ["action", "unlock"]);
    expect(isComplete(code)).toBe(false);
    expect(fill(code, ["how", '"42"'])).toBe('await alert.unlock("Stop", "Call {who}", ["42"])');
    expect(fill('let who = await alert.unlock("A", "", config.codes)', ["how", "local.codes"])).toBe('let who = await alert.unlock("A", "", local.codes)');
    expect(line(alertForm('await alert.show("A", "", if x then Tone.Info else Tone.Warn)'))).toBe("code");
  });

  it("renames a button together with its row, whatever the order of the rows", () => {
    let s = ASK;
    // Typed letter by letter, passing through the other button's text.
    for (const t of ["", "K", "Keep it", "Keep it here"]) s = fill(s, ["button0", `"${t}"`]);
    expect(s).toContain('["Keep it here", "Keep it"], Tone.Warn');
    expect(s).toContain('"Keep it here" => reset local.n');
    expect(s).toContain('"Keep it" => {\n    match local.x { "Scrap it" => stop _ => stop }');
    expect(s).toContain("// red bin");
    const same = fill(ASK, ["button0", '"Keep it"']);
    expect(isComplete(same)).toBe(false);
    expect(line(alertForm(same))).toContain("Two buttons say the same");
  });

  it("adds and drops rows with their buttons", () => {
    const three = fill(ASK, ["count", "3"]);
    expect(isComplete(three)).toBe(false);
    const named = fill(three, ["button2", '"Ask later"']);
    expect(isComplete(named)).toBe(true);
    expect(named).toContain('["Scrap it", "Keep it", "Ask later"]');
    expect(named).toContain('"Ask later" => {}\n}');
    const one = fill(named, ["count", "1"]);
    expect(one).toContain('["Scrap it"]');
    expect(one).not.toContain('"Keep it" =>');
    expect(one).toContain('"Scrap it" => reset local.n');
    expect(fill('match await alert.ask("Q", "", ["A"]) { "A" => stop }', ["count", "2"], ["button1", '"B"'])).toBe('match await alert.ask("Q", "", ["A", "B"]) { "A" => stop \n"B" => {}\n}');
  });
});

describe.runIf(wasmAvailable)("popups with the compiler (A-54)", () => {
  let client: LocalEngineClient;
  let view: ViewModel;
  let station: StationView;
  beforeAll(async () => {
    client = new LocalEngineClient(loadWasm());
    view = (await client.open("mem://alerts", readRepoFile("examples/packing_alerts.gembarq"))).view;
    station = view.stations[0]!;
  });

  it("every popup in the example has words and a form", () => {
    const text = readRepoFile("examples/packing_alerts.gembarq");
    const calls: string[] = [];
    const walk = (body: readonly StmtView[]): void => {
      for (const s of body) {
        const src = text.slice(s.span.from, s.span.to);
        if (/^(let \w+ = |match )?await alert\./.test(src)) calls.push(src);
        for (const b of [...(s.branches ?? []), ...(s.arms ?? [])]) walk(b.body);
      }
    };
    station.events.forEach((e) => walk(e.body));
    expect(calls).toHaveLength(5);
    for (const c of calls) {
      expect(describeAction(c), c).not.toBeNull();
      expect(alertForm(c), c).not.toBeNull();
    }
  });

  it("what the list offers compiles once its blanks are filled", async () => {
    const list = actionChoices(view, station).map((c) => c.src);
    const text = readRepoFile("examples/packing_alerts.gembarq");
    for (const [i, c] of alertChoices().entries()) {
      expect(list).toContain(c.src);
      const opened = await client.open(`mem://offer${i}`, text.replace("on pack_right.click {", `$&\n${c.src.replaceAll("…", "x")}`));
      expect(opened.diagnostics, c.src).toEqual([]);
    }
  });

  it("suggests the buttons as rows, and the calls as actions", () => {
    const labels = (before: string, draft: string): string[] => suggestIn(view, { before }, draft, draft.length)?.items.map((x) => x.label) ?? [];
    const head = "station Packing {\n  events {\n    on help.click {\n      ";
    expect(labels(head, "al")).toEqual(expect.arrayContaining(["alert.show", "alert.ask", "alert.hold", "alert.unlock"]));
    expect(labels(`${head}match await alert.ask("Q", "", ["Yes", "No"]) {\n        `, "")).toEqual(['"Yes"', '"No"', "_"]);
  });
});
