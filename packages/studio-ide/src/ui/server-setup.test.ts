import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fireEvent, render, screen, within } from "@testing-library/svelte";
import type { IrApp } from "@gembarq/ir-types";
import { parseScenarioFile, type MockScenarioFile } from "@gembarq/mock-sim";
import { describe, expect, it, vi } from "vitest";
import { checkServers } from "../model/server-checks.js";
import type { Switches } from "../model/switches.js";
import RowsTable from "./RowsTable.svelte";
import { ServersFile } from "./servers-file.svelte.js";
import ServerSetup from "./ServerSetup.svelte";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
function app(name: string): IrApp {
  const raw = readFileSync(path.join(root, `tests/fixtures/ir/${name}.snap`), "utf8");
  return JSON.parse(raw.slice(raw.indexOf("\n{") + 1)) as IrApp;
}
const ir = app("mes_station_rest");
const orders = app("rest_orders");
const order = { id: "WO-1", partNo: "P", quantity: 1, status: "open", note: null, version: 1, updatedAt: "2026-01-01T00:00:00Z" };

function setup(text: string, app: IrApp = ir) {
  const source = new ServersFile();
  source.load(text);
  const onScenario = vi.fn();
  const onNext = vi.fn();
  const onShow = vi.fn();
  const props = (more: object = {}) => {
    const parsed = parseScenarioFile(source.text);
    const findings = parsed.ok ? checkServers(app, parsed.file, Object.keys(parsed.file.scenarios)[0]!) : [];
    return { ir: app, file: source, parsed, findings, fileName: "line.mocks.json", canSave: true, running: true, scenario: null, calls: [], focus: null, onScenario, onNext, onShow, onSave: async () => null, onEdit: (t: string, typing?: boolean) => { source.edit(t, typing); void view.rerender(props(more)); }, onUndo: (redo: boolean) => { if (redo) source.redo(); else source.undo(); void view.rerender(props(more)); }, ...more };
  };
  const view = render(ServerSetup, { props: props() });
  return { onScenario, onNext, onShow, source, file: () => JSON.parse(source.text) as MockScenarioFile, show: (more: object) => view.rerender(props(more)) };
}

describe("ServerSetup (A-72)", () => {
  it("adds a problem in two presses, changes it, and gives it to the app", async () => {
    const s = setup(JSON.stringify({ scenarios: { happy_path: {} } }));
    await fireEvent.click(screen.getByRole("button", { name: /^POST login/ }));
    await fireEvent.click(screen.getByRole("button", { name: "Add a case to Mes.login" }));
    await fireEvent.click(screen.getByRole("button", { name: /401 Not signed in/ }));
    expect(s.file().scenarios["happy_path"]!["Mes.login"]).toEqual([{ status: 401, body: { message: "Please sign in again" } }]);

    // Only for certain calls: the rest need an answer again.
    await fireEvent.click(screen.getByRole("button", { name: "+ Only for certain calls" }));
    await fireEvent.change(screen.getByLabelText("Value"), { target: { value: "BAD-1" } });
    expect(s.file().scenarios["happy_path"]!["Mes.login"]![0]!.match).toEqual({ "body.badge": "BAD-1" });
    await fireEvent.click(screen.getByRole("button", { name: "Answer all the others" }));
    expect(s.file().scenarios["happy_path"]!["Mes.login"]).toHaveLength(2);
    expect(screen.queryByText("Calls that fit none of these get no answer.")).toBeNull();

    // The second one is open now: use it once.
    await fireEvent.click(screen.getByRole("button", { name: "Use for the next call" }));
    expect(s.onNext).toHaveBeenCalledWith("Mes.login", expect.objectContaining({ status: 200 }));
  });

  it("says what is wrong with typed data and keeps the last good data", async () => {
    const s = setup(JSON.stringify({ scenarios: { a: { "Mes.login": [{ status: 200, body: { operatorId: "1" } }] } } }));
    await fireEvent.click(screen.getByRole("button", { name: /^POST login/ }));
    // Its only case is open already, as a form.
    await fireEvent.click(screen.getByRole("button", { name: "Show as text" }));
    const body = screen.getByRole("textbox", { name: "What it sends" });
    await fireEvent.input(body, { target: { value: '{"operatorId": ' } });
    expect(screen.getByRole("alert").textContent).toBe("This is not right yet. Line 1: A value is missing at the end");
    expect(s.file().scenarios["a"]!["Mes.login"]![0]!.body).toEqual({ operatorId: "1" });
    await fireEvent.input(body, { target: { value: "Unknown badge" } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(s.file().scenarios["a"]!["Mes.login"]![0]!.body).toBe("Unknown badge");
  });

  it("marks the case that answered, and opens the one the Timeline asks for", async () => {
    const s = setup(JSON.stringify({ scenarios: { a: { "Mes.login": [{ name: "Wrong badge", match: { "body.badge": "BAD*" }, status: 401 }, { status: 200 }] } } }));
    const rule = { scenario: "a", key: "Mes.login", index: 0 };
    await s.show({ focus: { kind: "case", ...rule }, calls: [{ id: 1, name: "Mes.login", status: 401, rule }] });
    const first = screen.getByText("Wrong badge").closest("li")!;
    expect(within(first).getByText("Answered")).toBeTruthy();
    expect(within(first).getByRole("button", { name: /Wrong badge/ }).getAttribute("aria-expanded")).toBe("true");
  });

  it("adds a scenario and goes to it", async () => {
    const s = setup(JSON.stringify({ scenarios: { a: {} } }));
    await fireEvent.click(screen.getByRole("button", { name: "Add a scenario" }));
    await fireEvent.click(screen.getByRole("button", { name: /Server is off/ }));
    expect(s.file().scenarios["server_down"]).toEqual({ "Mes.*": [{ fault: "network" }] });
    expect(s.onScenario).toHaveBeenCalledWith("server_down");
  });

  it("shows a damaged file as text", async () => {
    setup("{ nonsense");
    expect(screen.getByRole("alert").textContent).toContain("line.mocks.json has errors");
    await fireEvent.click(screen.getByRole("button", { name: "Show it as text" }));
    expect((screen.getByLabelText("Scenario file") as HTMLTextAreaElement).value).toBe("{ nonsense");
    await fireEvent.click(screen.getByRole("button", { name: /Line 1: A name in double quotes/ }));
    expect((screen.getByLabelText("Scenario file") as HTMLTextAreaElement).selectionStart).toBe(2);
  });
});

describe("made-up servers without lost work (A-73)", () => {
  const two = JSON.stringify({ scenarios: { a: { "Mes.login": [{ name: "One", status: 401 }, { name: "Two", status: 403, body: "no" }] }, b: { "Mes.login": [{ name: "Three", status: 500 }] } } });

  it("takes a deleted case and scenario back", async () => {
    const s = setup(two);
    await fireEvent.click(screen.getByRole("button", { name: /^POST login/ }));
    await fireEvent.click(screen.getByRole("button", { name: /^One/ }));
    await fireEvent.click(screen.getByRole("button", { name: "Delete this case" }));
    expect(s.file().scenarios["a"]!["Mes.login"]).toHaveLength(1);
    expect(screen.getByText(/Deleted the case “One”/)).toBeTruthy();
    // The keys stay here, although the button is gone.
    await fireEvent.keyDown(document.activeElement!, { key: "z", ctrlKey: true });
    expect(s.file()).toEqual(JSON.parse(two));
    await s.show({ usedBy: () => 2 });
    await fireEvent.click(screen.getByRole("button", { name: "Delete the scenario" }));
    expect(screen.getByText(/2 tests use it/)).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(Object.keys(s.file().scenarios)).toEqual(["a", "b"]);
  });

  it("does not carry unfinished text into another case", async () => {
    const s = setup(two);
    await fireEvent.click(screen.getByRole("button", { name: /^POST login/ }));
    await fireEvent.click(screen.getByRole("button", { name: /^One/ }));
    await fireEvent.input(screen.getByRole("textbox", { name: "What it sends" }), { target: { value: "{ half" } });
    expect(screen.getByRole("alert")).toBeTruthy();
    await s.show({ scenario: "b" });
    expect(screen.queryByRole("textbox", { name: "What it sends" })).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: /^Three/ }));
    expect((screen.getByRole("textbox", { name: "What it sends" }) as HTMLTextAreaElement).value).toBe("");
  });

  it("shows what does not fit, and mends it", async () => {
    const s = setup(JSON.stringify({ scenarios: { a: { "Mes.login": [{ status: 200, body: { operatorId: 7 } }] } } }));
    expect(screen.getByText("1 thing does not fit the app")).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Mes.login · Every call" }));
    expect(s.onShow).toHaveBeenCalledWith({ kind: "case", scenario: "a", key: "Mes.login", index: 0 });
    await fireEvent.click(screen.getByRole("button", { name: "Make it fit" }));
    expect(s.file().scenarios["a"]!["Mes.login"]![0]!.body).toMatchObject({ operatorId: "7" });
    expect(screen.queryByText(/does not fit the app/)).toBeNull();
  });

  it("asks what to do when somebody else changed the file", async () => {
    const onKeepMine = vi.fn(async () => null);
    const onLoadTheirs = vi.fn();
    const s = setup(two);
    s.source.conflict = "{}";
    await s.show({ onKeepMine, onLoadTheirs });
    await fireEvent.click(screen.getByRole("button", { name: "Load it" }));
    await fireEvent.click(screen.getByRole("button", { name: "Keep mine" }));
    expect([onLoadTheirs.mock.calls.length, onKeepMine.mock.calls.length]).toEqual([1, 1]);
  });
});

describe("the data of the made-up servers (A-73)", () => {
  const file = JSON.stringify({ scenarios: { a: { "OrderServer.*": [{ collection: "orders" }] } }, collections: { orders: { path: "/orders", answer: { items: "$rows", total: "$total" }, new: { status: "open", version: 1, updatedAt: "$now" }, rows: [order] } } });

  it("shows rows as they are now, and keeps them as the start", async () => {
    const onReset = vi.fn();
    const s = setup(file, orders);
    await s.show({ part: "data", onReset, dataNow: { rows: { orders: [{ ...order, id: "WO-2" }, order] }, records: {} } });
    expect(screen.queryByText("WO-2")).toBeNull();
    await fireEvent.click(screen.getByRole("radio", { name: "Now" }));
    expect(screen.getByText("WO-2")).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Start again" }));
    expect(onReset).toHaveBeenCalledWith("orders");
    await fireEvent.click(screen.getByRole("button", { name: "Keep as the start" }));
    expect(s.file().collections!["orders"]!.rows).toHaveLength(2);
  });

  it("starts empty, and fills again with rows that fit", async () => {
    const s = setup(file, orders);
    await s.show({ part: "data" });
    await fireEvent.click(screen.getByRole("button", { name: "Delete row 1" }));
    expect(s.file().collections!["orders"]!.rows).toEqual([]);
    expect(screen.getByText("No rows: the app starts with an empty list.")).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Add a row" }));
    expect(s.file().collections!["orders"]!.rows![0]).toMatchObject({ id: "id 1", quantity: 1, status: "open" });
    // The values of a word list are there to pick.
    await fireEvent.change(screen.getByLabelText("status, row 1"), { target: { value: "hold" } });
    expect(s.file().collections!["orders"]!.rows![0]).toMatchObject({ status: "hold" });
  });

  it("takes a piece of a spreadsheet, and marks what does not fit", async () => {
    const s = setup(file, orders);
    await s.show({ part: "data" });
    await fireEvent.paste(screen.getByLabelText("id, row 1"), { clipboardData: { getData: () => "Part no\tID\tQuantity\r\nBOLT\tWO-7\t1,250\r\nNUT\tWO-8\tmany\r\n" } });
    expect(s.file().collections!["orders"]!.rows).toEqual([{ ...order, id: "WO-7", partNo: "BOLT", quantity: 1250 }, expect.objectContaining({ id: "WO-8", partNo: "NUT", quantity: "many", status: "open" })]);
    const cell = screen.getByLabelText("quantity, row 2");
    expect(cell.getAttribute("aria-invalid")).toBe("true");
    expect(cell.closest("td")!.title).toBe("“quantity” in row 2 should be a whole number.");
  });

  it("has the settings, folders and records of the app", async () => {
    const s = setup(JSON.stringify({ scenarios: { a: {} } }), orders);
    await s.show({ part: "data" });
    const url = screen.getByLabelText("orders_url") as HTMLInputElement;
    expect(url.placeholder).toBe("made up");
    await fireEvent.change(url, { target: { value: "http://test" } });
    expect(s.file().config).toEqual({ orders_url: "http://test" });
    await fireEvent.change(url, { target: { value: "" } });
    expect(s.file()).toEqual({ scenarios: { a: {} } });
  });

  it("makes files in a folder", async () => {
    const s = setup(JSON.stringify({ scenarios: { a: {} } }), app("log_files"));
    await s.show({ part: "data" });
    const folder = within(screen.getByRole("region", { name: "Folder “tester_logs”" }));
    await fireEvent.click(folder.getByRole("button", { name: "Add a file" }));
    const [name] = Object.keys(s.file().folders!["tester_logs"]!);
    expect(name).toMatch(/\.csv$/);
    await fireEvent.change(folder.getByLabelText("Name"), { target: { value: "a.csv" } });
    await fireEvent.input(folder.getByLabelText("Text of a.csv"), { target: { value: "x" } });
    expect(s.file().folders).toEqual({ tester_logs: { "a.csv": "x" } });
  });
});

describe("ServersFile (A-73)", () => {
  it("takes typing back in one step, and other changes one by one", () => {
    let t = 0;
    const f = new ServersFile(() => t);
    f.load("a");
    for (const text of ["ab", "abc"]) f.edit(text, true);
    t = 5000;
    f.edit("abcd", true);
    f.edit("x");
    expect([f.unsaved, f.undo(), f.text, f.undo(), f.text, f.undo(), f.text, f.undo()]).toEqual([true, true, "abcd", true, "abc", true, "a", false]);
    expect(f.unsaved).toBe(false);
    f.redo();
    f.edit("new");
    expect(f.canRedo).toBe(false);
  });

  it("does not count made-up answers as work of the author", () => {
    const f = new ServersFile();
    f.load(null);
    f.fill("made up");
    expect([f.unsaved, f.canSave, f.madeUp]).toEqual([false, true, true]);
    f.edit("mine");
    expect([f.unsaved, f.madeUp]).toEqual([true, false]);
    f.markSaved("mine");
    expect([f.unsaved, f.canSave]).toEqual([false, false]);
  });

  it("follows renamed scenarios, unless that was undone", () => {
    const f = new ServersFile();
    f.rename("a", "b");
    f.rename("b", "c");
    expect([f.nameNow("a", ["c"]), f.nameNow("a", ["a"]), f.nameNow("x", ["c"])]).toEqual(["c", "a", "x"]);
  });
});

describe("RowsTable", () => {
  it("changes a cell, adds a row like the last and deletes one", async () => {
    const onRows = vi.fn();
    render(RowsTable, { props: { label: "Rows", rows: [{ id: "A-1", n: 1, ok: true }, { id: "A-2", n: 2, ok: true }], onRows } });
    await fireEvent.change(screen.getByLabelText("n, row 2"), { target: { value: "7" } });
    expect(onRows).toHaveBeenLastCalledWith([{ id: "A-1", n: 1, ok: true }, { id: "A-2", n: 7, ok: true }]);
    await fireEvent.click(screen.getByRole("button", { name: "Add a row" }));
    expect(onRows.mock.lastCall![0]).toHaveLength(3);
    expect(onRows.mock.lastCall![0][2]).toEqual({ id: "A-3", n: 3, ok: true });
    await fireEvent.click(screen.getByRole("button", { name: "Delete row 1" }));
    expect(onRows).toHaveBeenLastCalledWith([{ id: "A-2", n: 2, ok: true }]);
  });
});

describe("answers without JSON (A-74)", () => {
  const login = JSON.stringify({ scenarios: { a: { "Mes.login": [{ status: 200, body: { operatorId: "OP-1", displayName: "Ann", extra: 5 } }] } } });

  it("changes an answer in a form, field by field", async () => {
    const s = setup(login);
    await fireEvent.click(screen.getByRole("button", { name: /^POST login/ }));
    const form = screen.getByRole("group", { name: "What it sends" });
    await fireEvent.change(within(form).getByLabelText("displayName"), { target: { value: "Bea" } });
    expect(s.file().scenarios["a"]!["Mes.login"]![0]!.body).toEqual({ operatorId: "OP-1", displayName: "Bea", extra: 5 });
    expect(within(form).getByText("extra").title).toBe("The app does not use this");
  });

  it("shows the answer that Preview made up, and takes it over", async () => {
    const s = setup(JSON.stringify({ scenarios: { a: {} } }));
    await fireEvent.click(screen.getByRole("button", { name: /^POST login/ }));
    expect(screen.getByRole("group", { name: "Made-up answer" })).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Change the made-up answer" }));
    expect(s.file().scenarios["a"]!["Mes.login"]).toHaveLength(1);
    expect(screen.getByRole("group", { name: "What it sends" })).toBeTruthy();
  });

  it("switches a request and a server with pictures, without touching the file", async () => {
    const s = setup(login);
    let switches: Switches = {};
    const onSwitches = (to: Switches): void => { switches = to; void s.show({ switches, onSwitches }); };
    await s.show({ switches, onSwitches });
    await fireEvent.click(screen.getByRole("button", { name: /^login: Works/ }));
    await fireEvent.click(screen.getByRole("radio", { name: "Says no" }));
    expect(switches).toEqual({ "Mes.login": { mood: "no" } });
    await fireEvent.click(screen.getByRole("radio", { name: "Not signed in" }));
    expect(switches).toEqual({ "Mes.login": { mood: "no", status: 401 } });
    expect(screen.getByRole("button", { name: /^login: Not signed in/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Mes: Mixed/ })).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: /^Mes: Mixed/ }));
    await fireEvent.click(screen.getByRole("radio", { name: "Off" }));
    expect(Object.values(switches)).toEqual([{ mood: "off" }, { mood: "off" }, { mood: "off" }]);
    await fireEvent.click(screen.getByRole("button", { name: "Put all back" }));
    expect(switches).toEqual({});
    expect(s.source.text).toBe(login);
    await s.show({ switches, onSwitches, cannotSwitch: "Not now" });
    expect((screen.getByRole("button", { name: /^login: Works/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("tries a request without the app, and forgets the answer when something changes", async () => {
    const s = setup(login);
    await fireEvent.click(screen.getByRole("button", { name: /^POST login/ }));
    await fireEvent.click(screen.getByRole("button", { name: "Try it" }));
    const form = screen.getByRole("form", { name: "Try Mes.login" });
    await fireEvent.submit(form);
    const got = await within(form).findByRole("group", { name: "What Mes.login sent and got back" });
    expect(within(got).getByText("it worked")).toBeTruthy();
    expect(within(got).getByText("Ann")).toBeTruthy();
    await s.show({ switches: { "Mes.login": { mood: "off" } } });
    expect(within(form).queryByRole("group", { name: /got back/ })).toBeNull();
    await fireEvent.submit(form);
    expect(await within(form).findByText("No connection")).toBeTruthy();
  });

  it("shows the last call in place", async () => {
    const s = setup(login);
    await s.show({ calls: [{ id: 1, name: "Mes.login", method: "POST", path: "/auth/operator", headers: [], signIn: null, sent: '{"badge":"OP-9"}', status: 200, answer: '{"operatorId":"OP-1"}', tries: 1, sample: false }] });
    await fireEvent.click(screen.getByRole("button", { name: /^POST login/ }));
    await fireEvent.click(screen.getByRole("button", { name: "Last call" }));
    expect(screen.getByText("OP-9")).toBeTruthy();
    const detail = screen.getByRole("group", { name: "What Mes.login sent and got back" });
    await fireEvent.click(within(detail).getByRole("button", { name: "Show as text" }));
    expect(within(detail).getByText('{"badge":"OP-9"}')).toBeTruthy();
  });
});
