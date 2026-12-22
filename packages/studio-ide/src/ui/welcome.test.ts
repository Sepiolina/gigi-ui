import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LocalEngineClient } from "../engine/client.js";
import { MemoryStudioHost } from "../host.js";
import { loadWasm, memoryStorage, readRepoFile, wasmAvailable } from "../test-utils.js";
import type { StudioApi, StudioExample } from "./api.js";
import { RECENT_KEY } from "./prefs.js";
import Studio from "./Studio.svelte";
import { BROKEN } from "../model/problems.fixture.js";

const examples: StudioExample[] = [
  {
    id: "mes_station_rest",
    title: "MES station (REST)",
    blurb: "REST station",
    load: async () => ({
      source: readRepoFile("examples/mes_station_rest.gembarq"),
      mocks: readRepoFile("examples/mes_station_rest.mocks.json"),
    }),
  },
];

async function mount(host: MemoryStudioHost) {
  let api: StudioApi | undefined;
  render(Studio, { props: { host, engine: new LocalEngineClient(loadWasm()), examples, onReady: (a: StudioApi) => (api = a) } });
  await waitFor(() => expect(api).toBeDefined());
  return api!;
}

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  return () => vi.unstubAllGlobals();
});

describe.runIf(wasmAvailable)("welcome screen (A-33)", () => {
  it("creates a project folder and opens its app", async () => {
    const host = new MemoryStudioHost();
    const api = await mount(host);
    await fireEvent.click(within(screen.getByRole("region", { name: "Start from a screen" })).getByRole("button", { name: /New project…/ }));
    const dialog = await screen.findByRole("dialog", { name: "New project" });
    const name = within(dialog).getByLabelText("App name");
    await fireEvent.input(name, { target: { value: "" } });
    expect(within(dialog).getByRole("alert").textContent).toMatch(/name/);
    await fireEvent.input(name, { target: { value: "Line 7 Packing" } });
    expect(within(dialog).getByText(".gitignore")).toBeTruthy();
    await fireEvent.click(within(dialog).getByRole("button", { name: "Create folder…" }));
    await waitFor(() => expect(api.file?.path).toBe("/projects/line-7-packing/line-7-packing.gembarq"));
    expect(api.store?.text).toContain('app "Line 7 Packing"');
    expect(host.files.get("/projects/line-7-packing/.gitattributes")).toContain("eol=lf");
    expect(screen.queryByRole("dialog")).toBeNull();
    // It is now a recent file.
    expect(JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]")[0].path).toBe(api.file?.path);
  });

  it("starts a blank app that Save turns into a file", async () => {
    const host = new MemoryStudioHost();
    const api = await mount(host);
    await fireEvent.click(screen.getByRole("button", { name: /New app/ }));
    await waitFor(() => expect(api.file?.name).toBe("new-app.gembarq"));
    expect(api.file?.path).toBe("");
    expect(screen.getByText("not saved")).toBeTruthy();
    expect(screen.getByText("Not saved yet")).toBeTruthy();
    host.nextDialogPath = "/w/line.gembarq";
    expect(await api.save()).toBe(true);
    expect(api.file?.path).toBe("/w/line.gembarq");
    expect(host.files.get("/w/line.gembarq")).toContain('app "New App"');
    await waitFor(() => expect(screen.queryByText("not saved")).toBeNull());
  });

  it("opens an example as a copy and saves its mocks next to it", async () => {
    const host = new MemoryStudioHost();
    const api = await mount(host);
    await fireEvent.click(screen.getByRole("button", { name: /MES station \(REST\)/ }));
    await waitFor(() => expect(api.file?.name).toBe("mes_station_rest.gembarq"));
    expect(api.file?.path).toBe("");
    host.nextDialogPath = "/w/my_station.gembarq";
    expect(await api.save()).toBe(true);
    expect(host.files.get("/w/my_station.mocks.json")).toBe(readRepoFile("examples/mes_station_rest.mocks.json"));
  });

  it("reopens recent files and forgets missing ones", async () => {
    localStorage.setItem(
      RECENT_KEY,
      JSON.stringify([
        { path: "/w/gone.gembarq", name: "gone.gembarq", at: 2 },
        { path: "/w/line.gembarq", name: "line.gembarq", at: 1 },
      ]),
    );
    const host = new MemoryStudioHost({ "/w/line.gembarq": 'app "L" version "0.1.0" start Main\n\nstation Main {\n  title = "Main"\n}\n' });
    const api = await mount(host);
    const recent = screen.getByRole("region", { name: "Recent" });
    await fireEvent.click(within(recent).getByRole("button", { name: /^gone\.gembarq/ }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/no longer/);
    expect(within(recent).queryByRole("button", { name: /^gone\.gembarq/ })).toBeNull();
    await fireEvent.click(within(recent).getByRole("button", { name: /^line\.gembarq/ }));
    await waitFor(() => expect(api.file?.path).toBe("/w/line.gembarq"));
  });
});

describe.runIf(wasmAvailable)("problems on the canvas, sheet and outline (A-33)", () => {
  const src = [
    'app "FixIt" version "0.1.0" start Main',
    "enum Phase { Idle, Busy, Fail }",
    "station Main {",
    "  local { p: Phase = Phase.Idle }",
    "  events {",
    "    on station.enter {",
    "      match local.p {",
    "        Phase.Idle => stop",
    "      }",
    "    }",
    "  }",
    "}",
    "",
  ].join("\n");

  it("shows a red dot on the row and fixes it from there", async () => {
    const host = new MemoryStudioHost({ "fix.gembarq": src }, "fix.gembarq");
    const api = await mount(host);
    // The outline counts the station's errors.
    const tree = await screen.findByRole("tree");
    await waitFor(() => expect(within(tree).getByRole("img", { name: "1 error" })).toBeTruthy());
    await fireEvent.click(screen.getByRole("tab", { name: "Events" }));
    const sheet = screen.getByRole("region", { name: "Event Sheet" });
    await fireEvent.click(within(within(sheet).getByRole("tablist", { name: "Event scope" })).getByRole("tab", { name: /^Main/ }));
    const dot = await screen.findByRole("button", { name: "1 error in this block" });
    await fireEvent.click(dot);
    const pop = screen.getByRole("group", { name: "Problems in this block" });
    expect(pop.textContent).toMatch(/Phase\.Busy|not exhaustive|missing/i);
    await fireEvent.click(within(pop).getByRole("button", { name: /Add missing match arms/ }));
    await waitFor(() => expect(api.store?.text).toContain("Phase.Busy =>"));
    await waitFor(() => expect(screen.queryByRole("button", { name: "1 error in this block" })).toBeNull());
    expect(within(tree).queryByRole("img", { name: "1 error" })).toBeNull();
  });

  it("puts a dot on the canvas widget whose prop has the error", async () => {
    // The canvas draws the last version that built; the error arrives afterwards (a git pull).
    const clean = BROKEN.replace("text: nope", 'text: "Hi"').replace("local.missing", "local.n").replace("go.clicked", "go.click");
    const host = new MemoryStudioHost({ "p.gembarq": clean }, "p.gembarq");
    const api = await mount(host);
    await waitFor(() => expect(document.querySelector("[data-widget-name='msg']")).toBeTruthy(), { timeout: 3000 });
    host.externalWrite("p.gembarq", BROKEN);
    await waitFor(() => expect(api.store?.text).toBe(BROKEN));
    const dot = await screen.findByRole("button", { name: "1 error in Text #msg" }, { timeout: 3000 });
    await fireEvent.click(dot);
    expect(screen.getByRole("group", { name: "Problems in Text #msg" }).textContent).toContain("unresolved identifier 'nope'");
  });
});

describe.runIf(wasmAvailable)("crash recovery (A-33)", () => {
  const src = 'app "L" version "0.1.0" start Main\n\nstation Main {\n  title = "Main"\n}\n';

  it("keeps unsaved changes and offers them after a crash", async () => {
    const host = new MemoryStudioHost({ "/w/line.gembarq": src }, "/w/line.gembarq");
    const first = await mount(host);
    await first.store!.replaceText(src.replace('"Main"\n}', '"Packing"\n}'), "Edit");
    // Debounced: the draft is kept shortly after the edit.
    await waitFor(() => expect(localStorage.getItem("gembarq.studio.draft:/w/line.gembarq")).toContain("Packing"), { timeout: 2000 });
    cleanup(); // the window goes away without saving

    const api = await mount(host);
    const banner = await screen.findByRole("alert");
    expect(banner.textContent).toMatch(/Unsaved changes to line\.gembarq/);
    await fireEvent.click(within(banner).getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(api.store?.text).toContain('"Packing"'));
    expect(api.store?.dirty).toBe(true);
    // Saving drops the draft.
    expect(await api.save()).toBe(true);
    await waitFor(() => expect(localStorage.getItem("gembarq.studio.draft:/w/line.gembarq")).toBeNull());
  });

  it("drops the draft when the author discards it", async () => {
    localStorage.setItem(
      "gembarq.studio.draft:/w/line.gembarq",
      JSON.stringify({ path: "/w/line.gembarq", name: "line.gembarq", text: "old", baseText: src, at: Date.now() }),
    );
    const host = new MemoryStudioHost({ "/w/line.gembarq": src }, "/w/line.gembarq");
    const api = await mount(host);
    const banner = await screen.findByRole("alert");
    await fireEvent.click(within(banner).getByRole("button", { name: "Discard" }));
    expect(localStorage.getItem("gembarq.studio.draft:/w/line.gembarq")).toBeNull();
    expect(api.store?.text).toBe(src);
  });

  it("lists drafts of never-saved apps on the welcome screen", async () => {
    localStorage.setItem(
      "gembarq.studio.draft:untitled:new-app.gembarq",
      JSON.stringify({ path: "", name: "new-app.gembarq", text: src.replace("Main\"\n}", "Main2\"\n}"), baseText: src, at: Date.now() }),
    );
    const api = await mount(new MemoryStudioHost());
    await fireEvent.click(screen.getByRole("button", { name: /new-app\.gembarq Not saved · kept/ }));
    await waitFor(() => expect(api.store?.text).toContain("Main2"));
    expect(api.file?.path).toBe("");
  });
});

describe.runIf(wasmAvailable)("pre-publish checklist (A-33)", () => {
  it("checks errors, version and mocks, and offers a bump after a publish", async () => {
    const src = readRepoFile("examples/mes_station_rest.gembarq");
    const mocks = JSON.parse(readRepoFile("examples/mes_station_rest.mocks.json")) as { scenarios: Record<string, Record<string, unknown>> };
    // Leave one endpoint without an answer.
    for (const sc of Object.values(mocks.scenarios)) {
      delete sc["Mes.scan"];
      delete sc["Mes.*"];
    }
    const host = new MemoryStudioHost({ "/w/mes.gembarq": src, "/w/mes.mocks.json": JSON.stringify(mocks) }, "/w/mes.gembarq");
    const api = await mount(host);
    await fireEvent.click(await screen.findByRole("button", { name: /Publish…/ }));
    const checks = await screen.findByRole("region", { name: "Before you publish" });
    await waitFor(() => expect(checks.textContent).toContain("1 endpoint has no mock"));
    expect(checks.textContent).toContain("Mes.scan");
    expect(checks.textContent).toContain("No errors");
    expect(checks.textContent).toContain("First publish");

    const dialog = screen.getByRole("dialog");
    await fireEvent.click(within(dialog).getByRole("button", { name: "Browse…" }));
    await fireEvent.click(within(dialog).getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(within(dialog).getByRole("status").textContent).toContain("Published"));
    await waitFor(() => expect(checks.textContent).toContain("Version is still 0.1.0"));
    expect(checks.textContent).toMatch(/No stations, widgets, events, fields or endpoints added or removed/);

    await fireEvent.click(within(checks).getByRole("button", { name: "Bump to 0.1.1" }));
    await waitFor(() => expect(api.store?.text).toContain('version "0.1.1"'));
    await waitFor(() => expect(checks.textContent).toContain("Version 0.1.1"));
  });
});

describe.runIf(wasmAvailable)("screen templates (A-33)", () => {
  it("adds a working station in one click and Undo takes it out", async () => {
    const src = 'app "L" version "0.1.0" start Main\n\nstation Main {\n  title = "Main"\n}\n';
    const host = new MemoryStudioHost({ "/w/l.gembarq": src }, "/w/l.gembarq");
    const api = await mount(host);
    await fireEvent.click(await screen.findByRole("button", { name: "Add a screen…" }));
    const dialog = screen.getByRole("dialog", { name: "Add a screen" });
    await fireEvent.click(within(dialog).getByRole("button", { name: /Scan and confirm/ }));
    await waitFor(() => expect(api.store?.text).toContain("station Scan {"));
    await waitFor(() => expect((screen.getByRole("combobox", { name: "Station" }) as HTMLSelectElement).value).toBe("Scan"));
    expect(api.store?.snapshot.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(api.store?.undoTitle).toBe("Add Scan and confirm");
    await api.store!.undo();
    await waitFor(() => expect(api.store?.text).toBe(src));
  });
});

describe.runIf(wasmAvailable)("help where it's needed (A-33)", () => {
  it("explains a setting from its descriptor and lists shortcuts on Ctrl+/", async () => {
    const host = new MemoryStudioHost({ "/w/mes.gembarq": readRepoFile("examples/mes_station_rest.gembarq") }, "/w/mes.gembarq");
    await mount(host);
    await fireEvent.click(await screen.findByRole("button", { name: "Button #sign_in" }));
    const help = await screen.findByRole("button", { name: "What is variant?" });
    expect(help.getAttribute("title")).toMatch(/Variant\.Primary/);
    await fireEvent.click(help);
    expect(help.getAttribute("aria-expanded")).toBe("true");
    expect(document.getElementById(help.getAttribute("aria-controls")!)?.textContent).toMatch(/main action/);

    await fireEvent.keyDown(window, { key: "/", ctrlKey: true });
    const dialog = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
    expect(within(dialog).getByRole("region", { name: "Layout canvas" }).textContent).toContain("Zoom in");
    await fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Keyboard shortcuts" })).toBeNull());
  });
});

describe.runIf(wasmAvailable)("compact density (A-33)", () => {
  it("switches the whole shell and remembers the choice", async () => {
    await mount(new MemoryStudioHost());
    await fireEvent.click(screen.getByRole("button", { name: /New app/ }));
    const toggle = await screen.findByRole("button", { name: "Compact layout" });
    expect(document.documentElement.dataset["density"]).toBe("comfortable");
    await fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    await waitFor(() => expect(document.documentElement.dataset["density"]).toBe("compact"));
    expect(localStorage.getItem("gembarq.studio.density")).toBe("compact");
  });
});
