/**
 * The Event Sheet and the canvas with the parts of a record station (A-81, A-82): banner
 * messages, locked values, popups, a list to choose from, and records looked up and saved.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { StationView, ViewModel } from "@gembarq/ir-types/edit";
import { LocalEngineClient } from "../engine/client.js";
import { loadWasm, readRepoFile, wasmAvailable } from "../test-utils.js";
import { alertForm } from "./alerts.js";
import { openAnswers } from "./answers.js";
import { actionChoices, conditionChoices, describeAction, describeHead, describePattern, partKind, triggerChoices } from "./catalog.js";
import { insideBlock, scopeAt, suggestAt, type PlaceScope } from "./complete.js";
import { askChoices, formFor, type Form } from "./forms.js";
import { actionLook, triggerLook } from "./look.js";
import { eventOf, readyPiece } from "./starters.js";
import { palette } from "./canvas.js";

const src = readRepoFile("examples/batch_record.gembarq");
const line = (f: Form | null): string =>
  f ? f.parts.map((p) => (p.kind === "text" ? p.text : p.kind === "choice" ? `[${p.options.find((o) => o.src === p.src)?.label}]` : `<${p.src}>`)).join(" ") : "code";

describe.runIf(wasmAvailable)("a record station in the Event Sheet", () => {
  let client: LocalEngineClient;
  let view: ViewModel;
  let station: StationView;
  let scope: PlaceScope;
  const kindOf = (n: string): string | undefined => partKind(view, station, n);
  const words = (s: string): string | null => describeAction(s, kindOf);
  beforeAll(async () => {
    client = new LocalEngineClient(loadWasm());
    view = (await client.open("mem://batch", src)).view;
    station = view.stations[0]!;
    scope = scopeAt(view, insideBlock(src, station.events.find((e) => e.triggerSrc.startsWith("save.click"))!.span));
  });

  it("reads its actions as sentences", () => {
    expect(words('info.fail("{serial} is not saved")')).toBe('Show "{serial} is not saved" as a problem in the info banner');
    expect(words("batch.lock()")).toBe("Lock the batch panel");
    expect(words("note_popup.open()")).toBe("Open the note popup");
    expect(words("save.focus()")).toBe("Put the cursor in the save button");
    expect(words("await store.add({ serial: local.serial })")).toBe("Save a record in store");
    expect(words('await store.export("Batch record.csv")')).toBe("Export store to a file");
    expect(words('let before = await store.find("serial", local.serial)')).toBe("Look for the serial in store, kept as “before”");
    expect(words("let serial = local.serial")).toBe("Keep the serial as “serial”");
    expect(words("let entry = {\n  serial: local.serial,\n  glue_batch: local.glue_batch,\n}")).toBe("Keep serial, glue batch together as “entry”");
    expect(words("let row = {}")).toBe("Keep {} as “row”");
    const head = "match await alert.choose(";
    expect(describeHead(`${head}"Line", "", ["A"])`, view)).toBe("Let the operator choose: “Line”");
    expect(describeHead('match await store.find("serial", local.serial)', view)).toBe("Look for a record in store");
    expect(["Some(line)", "Some(_)", "None"].map((p) => describePattern(p, false, `${head}"Line", "", ["A"])`))).toEqual(["If one is chosen (called “line”)", "If one is chosen", "If it is closed without a choice"]);
    // A device with an action of the same name keeps its own words.
    expect(describeAction("await mes.add(1)", () => undefined)).toBeNull();
  });

  it("gives them an icon", () => {
    expect(['info.ok("x")', "batch.lock()", "save.focus()", "note_popup.open()", 'let b = await store.find("a", "b")', 'match await alert.choose("a", "", b)'].map((s) => actionLook(s).icon)).toEqual(["message", "lock", "field", "popup", "disk", "popup"]);
    expect(["batch.locked", "note_popup.shown", "note_popup.closed"].map((s) => triggerLook(s, view, station).icon)).toEqual(["lock", "popup", "popup"]);
  });

  it("offers them in the lists, ready to fill in", async () => {
    const actions = new Map(actionChoices(view, station).map((c) => [c.src, c.label]));
    expect(actions.get('info.ok("…")')).toBe("Show good news in the info banner");
    expect(actions.get("batch.lock()")).toBe("Lock the batch panel");
    expect(actions.get("await store.add(…)")).toBe("Save a record in the store");
    expect(actions.get("await store.export(…)")).toBe("Export to CSV: the store");
    expect([...actions.keys()].filter((s) => s.includes("undefined") || s.includes(".find("))).toEqual([]);
    expect(askChoices(view, scope).filter((c) => c.src.includes("store.")).map((c) => c.label)).toEqual(["Save a record in the store, with steps for when it fails", "Export the store to a file, with steps for when it fails", "Look for a record in the store"]);
    expect(triggerChoices(view, station).filter((c) => /^(batch|note_popup)\./.test(c.src)).map((c) => c.label)).toEqual(["When the batch panel is locked", "When the batch panel is unlocked", "When the note popup closes", "When the note popup is shown"]);
    expect(conditionChoices(view, station, []).filter((c) => c.src.includes("batch.")).map((c) => c.label)).toEqual(["If the batch panel is locked", "If the batch panel is not locked", "If something is missing in the batch panel", "If nothing is missing in the batch panel", "If the batch panel is shown", "If the batch panel is hidden"]);

    // Each one compiles once its blanks are filled.
    const picks = [...actions.keys()].filter((s) => /^(info|batch|note_popup|save|serial_in)\./.test(s));
    for (const [i, s] of picks.entries()) {
      const opened = await client.open(`mem://pick${i}`, src.replace("on add_note.click {", `$&\n${s.replaceAll("…", "x")}`));
      expect(opened.diagnostics, s).toEqual([]);
    }
  });

  it("fills them in with forms", async () => {
    const f = formFor("action", view, scope, 'info.warn("…")')!;
    expect(line(f)).toBe("Show [a warning] in the info banner that says <…>");
    expect(f.with("level", "fail")).toBe('info.fail(…)');
    expect(f.with("text", '"Stop"')).toBe('info.warn("Stop")');

    const add = formFor("action", view, scope, "await store.add(…)")!;
    expect(line(add)).toBe("Save in store <…> <…> <…> <…> <…> <…>");
    expect(add.with("0.job", "unit.job")).toBe("await store.add({ serial: …, job: unit.job, glue_batch: …, opened: …, note: …, at: … })");

    // A question without values has a form too: the button to change its request is there.
    const bare = src.replace("GET unit(", 'GET lines() "/lines" -> List<Serial>\n  GET unit(');
    const other = (await client.open("mem://bare", bare)).view;
    const ask = "match await Mes.lines() {\n  Ok(_) => stop\n  Err(_) => stop\n}";
    expect(line(formFor("action", other, scopeAt(other, insideBlock(bare, other.stations[0]!.events[0]!.span)), ask))).toBe("Ask Mes for “lines”");

    const find = 'let before = await store.find("serial", local.serial)';
    const g = formFor("action", view, scope, find)!;
    expect(line(g)).toBe("Look for a record in store [the serial] <local.serial>");
    expect(g.with("0", '"job"')).toBe('let before = await store.find("job", local.serial)');
    // One with rows keeps them.
    const rows = "{\n  Some(old) => stop\n  None => {}\n}";
    expect(formFor("action", view, scope, `match await store.find("serial", local.serial) ${rows}`)!.with("1", '"SN-1"')).toBe(`match await store.find("serial", "SN-1") ${rows}`);
  });

  it("fills in a list to choose from", () => {
    const rows = "{\n  Some(line) => set global.line = line\n  None => stop\n}";
    const full = `match await alert.choose("Line", "Which?", ["A", "B"], global.line, Tone.Warn) ${rows}`;
    const f = alertForm(full)!;
    expect(line(f)).toBe('Let the operator choose from a list in [yellow (a warning)] <"Line"> <"Which?"> <["A", "B"]> <global.line>');
    expect(f.with("title", '"Station"')).toBe(full.replace('"Line"', '"Station"'));
    expect(f.with("tone", "Tone.Info")).toBe(full.replace(", Tone.Warn", ""));
    // The colour comes after what is chosen now, so that keeps its place.
    expect(f.with("current", '""')).toBe(full.replace("global.line, Tone", "none, Tone"));
    const bare = 'match await alert.choose("…", "", ["…"]) {\n  Some(choice) => {}\n  None => stop\n}';
    expect(alertForm(bare)!.with("options", '["A"]')).toContain('alert.choose(…, "", ["A"]) {');
  });

  it("knows which answers have no row yet", () => {
    const open = (head: string, ...have: string[]): string[] => openAnswers(head, have.map((condSrc) => ({ condSrc })) as never, view, station).map((a) => a.pattern);
    expect(open('match await alert.choose("a", "", ["b"])', "Some(x)")).toEqual(["None"]);
    expect(open('match await store.find("serial", "b")')).toEqual(["Some(found)", "None"]);
    expect(open('match await store.find("serial", "b")', "_")).toEqual([]);
  });

  it("suggests them while typing", () => {
    const at = (text: string): string[] => {
      const all = src.replace("note_popup.open()", text);
      return (suggestAt(view, all, all.indexOf(text) + text.length)?.items ?? []).map((s) => s.insert);
    };
    expect(at("info.")).toEqual(expect.arrayContaining(['ok("…")', 'fail("…")', "clear()"]));
    expect(at("batch.")).toEqual(expect.arrayContaining(["lock()", "unlock()", "locked", "missing"]));
    expect(at("when batch.missing is Some(name) {\n toast.info(")).toContain("name");
  });
});

describe.runIf(wasmAvailable)("new pieces of a record station", () => {
  it("come with a name and a title, and an event can start from them", async () => {
    const client = new LocalEngineClient(loadWasm());
    const { view } = await client.open("mem://p", src);
    const s = view.stations[0]!;
    const piece = (kind: string) => readyPiece(palette().find((p) => p.id === kind)!.spec, view, s).widget;
    expect(piece("Popup")).toMatchObject({ id: "popup", props: [{ name: "title", exprSrc: '"Popup"' }] });
    expect(piece("LockPanel")).toMatchObject({ id: "values_panel", props: [{ name: "title", exprSrc: '"Values"' }] });
    expect(piece("StatusBanner").id).toBe("banner");
    expect(eventOf(s, s.widgets[1]!)).toBeNull();
  });
});
