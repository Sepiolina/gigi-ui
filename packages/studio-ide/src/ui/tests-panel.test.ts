import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { RawStep, Recording } from "../apptest/recorder.js";
import { LocalEngineClient } from "../engine/client.js";
import type { StudioHost } from "../host.js";
import { loadWasm, readRepoFile, wasmAvailable } from "../test-utils.js";
import RecordBar from "./RecordBar.svelte";
import { TestBench } from "./test-bench.svelte.js";
import TestsPanel from "./TestsPanel.svelte";

const SOURCE = readRepoFile("examples/guided_entry.gembarq");
const TESTS = readRepoFile("examples/guided_entry.tests.json");

function host(files: Map<string, string>): StudioHost {
  return {
    readCompanion: async (_p: string, name: string) => files.get(name) ?? null,
    writeCompanion: async (_p: string, name: string, text: string) => {
      files.set(name, text);
      return { ok: true };
    },
  } as unknown as StudioHost;
}

describe.runIf(wasmAvailable)("the tests of the open app (A-66)", () => {
  let client: LocalEngineClient;
  beforeAll(() => {
    client = new LocalEngineClient(loadWasm());
  });
  const bench = (files: Map<string, string>) => new TestBench(() => ({ client, host: host(files), path: "/w/line.gembarq", name: "line.gembarq" }));

  it("runs them, and marks the results as old after an edit", async () => {
    const b = bench(new Map([["line.tests.json", TESTS]]));
    await b.load();
    const run = (only?: string) => void b.run(SOURCE, 1, null, only);
    const { rerender } = render(TestsPanel, { props: { bench: b, version: 1, cannotRecord: null, onRun: run, onRecord: () => undefined } });
    await fireEvent.click(screen.getByRole("button", { name: "Run all tests" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/^\s*(All \d+|It) passed/));
    await rerender({ version: 2 });
    expect(screen.getByRole("status").textContent).toContain("before your last change");
  });

  it("deletes, brings back and renames without touching the rest of the file", async () => {
    const files = new Map([["line.tests.json", TESTS]]);
    const b = bench(files);
    await b.load();
    const name = b.tests[0]!.name;
    const gone = await b.remove(name);
    expect(b.taken(name)).toBe(false);
    if (typeof gone === "string") throw new Error(gone);
    expect(await b.put(gone.test, gone.index)).toBeNull();
    expect(files.get("line.tests.json")).toBe(TESTS);
    expect(await b.rename(name, "Better name")).toBeNull();
    expect(files.get("line.tests.json")).toBe(TESTS.replace(name, "Better name"));
  });

  it("does not write to a file with a mistake, and says what it is", async () => {
    const broken = '{ "tests": [{ "name": "A", "steps": [{ "pres": "Save" }] }] }';
    const files = new Map([["line.tests.json", broken]]);
    const b = bench(files);
    await b.load();
    render(TestsPanel, { props: { bench: b, version: 1, cannotRecord: null, onRun: () => undefined, onRecord: () => undefined } });
    expect(screen.getByRole("alert").textContent).toContain("line.tests.json has a mistake");
    expect(await b.add({ name: "B", steps: [{ press: "Save" }] })).toContain("Fix it first");
    expect(files.get("line.tests.json")).toBe(broken);
  });

  it("keeps an edit made by hand between two changes", async () => {
    const files = new Map<string, string>();
    const b = bench(files);
    await b.load();
    expect(await b.add({ name: "One", steps: [{ press: "Save" }] })).toBeNull();
    files.set("line.tests.json", files.get("line.tests.json")!.replace("Save", "Save all"));
    expect(await b.add({ name: "Two", steps: [{ see: "Saved" }] })).toBeNull();
    expect(files.get("line.tests.json")).toContain("Save all");
    expect(b.tests.map((t) => t.name)).toEqual(["One", "Two"]);
  });
});

describe("a test being recorded (A-66)", () => {
  const recording: Recording = { steps: [{ press: "Save" }], texts: ["Order saved", "Orders"], buttons: [{ target: "Save", can: false }], note: null };
  const words = [{ kind: "press", check: false, words: 'Press "Save"' }] as never;

  it("adds a check for a text on the screen, a button, or a text that is not there", async () => {
    const added: RawStep[] = [];
    render(RecordBar, {
      props: { recording, words, fileName: "a.tests.json", canSave: true, taken: () => false, onAdd: (s: RawStep) => void added.push(s), onRemove: () => undefined, onSave: async () => null, onCancel: () => undefined },
    });
    const pick = async (name: string | RegExp, find = "") => {
      await fireEvent.click(screen.getByRole("button", { name: "Check something" }));
      await fireEvent.input(screen.getByLabelText("Find a text on the screen"), { target: { value: find } });
      await fireEvent.click(screen.getByRole("button", { name }));
    };
    await pick("Order saved");
    await pick(/cannot be pressed/);
    await pick(/is not there/, "Error");
    expect(added).toEqual([{ see: "Order saved" }, { cannot_press: "Save" }, { not_see: "Error" }]);
  });

  it("asks for a name of its own, and warns when nothing is checked", async () => {
    const save = vi.fn(async () => null);
    render(RecordBar, {
      props: { recording, words, fileName: "a.tests.json", canSave: true, taken: (n: string) => n === "Old", onAdd: () => undefined, onRemove: () => undefined, onSave: save, onCancel: () => undefined },
    });
    await fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByText(/Nothing is checked yet/)).toBeTruthy();
    const name = screen.getByLabelText("What does this test show?");
    await fireEvent.input(name, { target: { value: "Old" } });
    await fireEvent.click(screen.getByRole("button", { name: "Save test" }));
    expect(screen.getByRole("alert").textContent).toContain("Another test has this name");
    expect(save).not.toHaveBeenCalled();
    await fireEvent.input(name, { target: { value: " New " } });
    await fireEvent.click(screen.getByRole("button", { name: "Save test" }));
    expect(save).toHaveBeenCalledWith("New");
  });
});
