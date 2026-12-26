import { describe, expect, it } from "vitest";
import { DocumentStore } from "../document/store.js";
import { LocalEngineClient } from "../engine/client.js";
import { loadWasm, readRepoFile, wasmAvailable } from "../test-utils.js";
import { barSpot } from "./canvas.js";
import { behaviorsOf, behaviorType, exampleName, folderName, folderSetup, keepsFiles, savesIn } from "./folders.js";
import { addableToApp } from "./outline.js";
import { eventOf, fillScreen, firstGrid, isBlank, plainWords, readyPiece, starterAppSource, withSpan, wordsSrc } from "./starters.js";
import { SCREEN_TEMPLATES } from "./templates.js";

const BLANK = `app "Try" version "0.1.0" start Main

station Main {
  title = "Main"

  layout {
  }
}
`;

describe("words on a piece (A-53)", () => {
  it("go to source and back, with quotes and braces kept as typed", () => {
    for (const w of ["Say hello", 'Press "OK"', "a \\ b", "{count}", ""]) expect(plainWords(wordsSrc(w))).toBe(w);
  });

  it("are not offered when the text is worked out from values", () => {
    expect(plainWords('"Count: {local.count}"')).toBeNull();
    expect(plainWords("local.message")).toBeNull();
  });
});

describe("new pieces (A-53)", () => {
  it("get a width that suits them, unless they have one", () => {
    expect(withSpan({ kind: "Button" }).props).toEqual([{ name: "span", exprSrc: "4" }]);
    expect(withSpan({ kind: "DataTable" }).props).toEqual([{ name: "span", exprSrc: "12" }]);
    const own = { kind: "Button", props: [{ name: "span", exprSrc: "2" }] };
    expect(withSpan(own)).toBe(own);
  });
});

describe("where the quick bar goes (A-53)", () => {
  const bar = { width: 200, height: 40 };
  const frame = { width: 600, height: 400 };
  const box = (left: number, top: number, width: number, height: number) => ({ left, top, right: left + width, bottom: top + height });

  it("above when there is room for the name tag too, else below", () => {
    expect(barSpot(box(20, 100, 300, 30), [], bar, frame)).toEqual({ left: 20, top: 34 });
    expect(barSpot(box(20, 20, 300, 30), [], bar, frame)).toEqual({ left: 20, top: 58 });
  });

  it("never over another widget", () => {
    const picked = box(20, 20, 560, 30);
    const others = [box(20, 60, 560, 30), box(20, 100, 560, 30)];
    const at = barSpot(picked, others, bar, frame);
    expect(at.top).toBeGreaterThanOrEqual(130);
    // A full screen: the bar goes under it.
    expect(barSpot(picked, [box(0, 55, 600, 345)], bar, frame).top).toBeGreaterThanOrEqual(400);
  });

  it("stays inside the screen on the right", () => {
    expect(barSpot(box(550, 100, 40, 30), [], bar, frame).left).toBe(400);
  });
});

describe.runIf(wasmAvailable)("ready-made screens and pieces compile (A-53)", () => {
  const engine = () => new LocalEngineClient(loadWasm());
  const problems = (s: { diagnostics: readonly { severity: string; message: string }[] }) => s.diagnostics.map((d) => `${d.severity}: ${d.message}`);

  it.each(SCREEN_TEMPLATES.map((t) => [t.id, t] as const))("a new app from %s has no problems", async (_id, t) => {
    const snap = await engine().open("file:///s.gembarq", starterAppSource(t));
    expect(problems(snap)).toEqual([]);
  });

  it("a blank screen keeps its name when it is filled", async () => {
    const e = engine();
    const snap = await e.open("file:///b.gembarq", BLANK);
    const main = snap.view.stations[0]!;
    expect(isBlank(main)).toBe(true);
    const filled = await e.open("file:///f.gembarq", fillScreen(BLANK, snap.view, main, SCREEN_TEMPLATES[0]!));
    expect(problems(filled)).toEqual([]);
    expect(filled.view.stations.map((s) => s.name)).toEqual(["Main"]);
    expect(isBlank(filled.view.stations[0]!)).toBe(false);
  });

  it("a text box comes with a value to keep, in one undo step, and names never clash", async () => {
    const store = await DocumentStore.open(engine(), "file:///p.gembarq", BLANK);
    const at = () => store.snapshot.view.stations[0]!;
    const add = async () => {
      const { widget, field } = readyPiece({ kind: "TextInput" }, store.snapshot.view, at());
      expect(field).not.toBeNull();
      await store.asOneStep("Add a text box", async () => {
        await store.command({ kind: "upsert_state_field", scope: { station: "Main" }, field: field! });
        await store.command({ kind: "insert_widget", parent: at().node, index: at().widgets.length, widget: firstGrid(widget) });
      });
    };
    await add();
    expect(store.text).toContain('text_box: String = ""');
    expect(store.text).toContain('TextInput#text_box(label: "Text box", bind: local.text_box, span: 6)');
    expect(problems(store.snapshot).filter((p) => p.startsWith("error"))).toEqual([]);
    expect(readyPiece({ kind: "TextInput" }, store.snapshot.view, at()).field?.name).toBe("text_box2");
    store.undo();
    await store.settled();
    expect(store.text).toBe(BLANK);
  });

  it("adds a file list with its folder, and a viewer that shows the picked file (A-60)", async () => {
    const store = await DocumentStore.open(engine(), "file:///f.gembarq", BLANK);
    const at = () => store.snapshot.view.stations[0]!;
    for (const kind of ["FileList", "FileView", "FolderField"]) {
      const { widget, field, behavior } = readyPiece({ kind }, store.snapshot.view, at());
      expect([field !== null, behavior !== undefined], kind).toEqual(kind === "FileList" ? [true, true] : [false, false]);
      if (field) await store.command({ kind: "upsert_state_field", scope: { station: "Main" }, field });
      if (behavior) await store.command({ kind: "upsert_behavior", scope: { station: "Main" }, behavior });
      await store.command({ kind: "insert_widget", parent: at().node, index: at().widgets.length, widget });
    }
    expect(store.text).toContain('Folder logs { folder: "logs" }');
    expect(store.text).toContain("FileList#files(folder: logs, bind: local.file)");
    expect(store.text).toContain("file: local.file");
    expect(problems(store.snapshot).filter((p) => p.startsWith("error"))).toEqual([]);
    // A second list keeps its own file.
    expect(readyPiece({ kind: "FileList" }, store.snapshot.view, at()).field).toEqual({ name: "file2", typeSrc: "File?", initSrc: "none" });
  });

  it("writes the lines each client PC needs for a folder (A-60)", async () => {
    const source = readRepoFile("examples/log_files.gembarq");
    const { view } = await engine().open("file:///l.gembarq", source);
    const [logs, archive] = behaviorsOf(view, view.stations[0]!, "Folder");
    expect([folderName(logs!), savesIn(source, logs!), savesIn(source, archive!)]).toEqual(["tester_logs", false, true]);
    expect(folderSetup("tester_logs", false)).toBe("[folders]\ntester_logs = 'D:\\tester_logs'");
    expect(folderSetup("log_archive", true)).toBe("[folders]\nlog_archive = { path = 'D:\\log_archive', write = true }");
    expect([behaviorType("Behavior<Folder>"), behaviorType("String")]).toEqual(["Folder", null]);
  });

  it("know where files end up and whether they wait (A-76)", async () => {
    const read = async (name: string) => {
      const source = readRepoFile(`examples/${name}.gembarq`);
      const { view } = await engine().open(`file:///${name}.gembarq`, source);
      return { source, folders: behaviorsOf(view, view.stations[0]!, "Folder") };
    };
    const { source, folders } = await read("shared_results");
    const [results] = folders;
    expect([savesIn(source, results!), keepsFiles(results!), exampleName(results!)]).toEqual([true, true, "line_results\\2026-12-26\\scale1_result.csv"]);
    const { folders: old } = await read("log_files");
    expect(old.map((b) => [keepsFiles(b), exampleName(b)])).toEqual([[false, null], [false, null]]);
  });

  it("finds the event of a button, and what an app does not have yet", async () => {
    const e = engine();
    const counter = await e.open("file:///c.gembarq", starterAppSource(SCREEN_TEMPLATES[0]!));
    const s = counter.view.stations[0]!;
    const button = s.widgets[0]!.children.find((w) => w.kind === "Button")!;
    expect(eventOf(s, button)?.triggerSrc).toBe(`${button.id}.click`);
    expect(addableToApp(counter.view).map((a) => a.what)).toEqual(["field", "server", "behavior"]);
    const mes = await e.open("file:///m.gembarq", readRepoFile("examples/mes_station_rest.gembarq"));
    expect(addableToApp(mes.view).map((a) => a.what)).not.toContain("server");
  });
});
