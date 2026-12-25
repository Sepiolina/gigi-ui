import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import type { IrApp } from "@gembarq/ir-types";
import type { MockScenarioFile } from "@gembarq/mock-sim";
import { describe, expect, it, vi } from "vitest";
import RowsTable from "./RowsTable.svelte";
import ServerSetup from "./ServerSetup.svelte";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const raw = readFileSync(path.join(root, "tests/fixtures/ir/mes_station_rest.snap"), "utf8");
const ir = JSON.parse(raw.slice(raw.indexOf("\n{") + 1)) as IrApp;

function setup(text: string) {
  let now = text;
  const onApply = vi.fn();
  const onScenario = vi.fn();
  const onNext = vi.fn();
  const props = (more: object = {}) => ({ ir, text: now, fileName: "line.mocks.json", canSave: true, dirty: true, running: true, scenario: null, calls: [], focus: null, onApply, onScenario, onNext, onSave: async () => null, onText: (t: string) => { now = t; void view.rerender(props()); }, ...more });
  const view = render(ServerSetup, { props: props() });
  return { onApply, onScenario, onNext, file: () => JSON.parse(now) as MockScenarioFile, show: (more: object) => view.rerender(props(more)) };
}

describe("ServerSetup (A-72)", () => {
  it("adds a problem in two presses, changes it, and gives it to the app", async () => {
    const s = setup(JSON.stringify({ scenarios: { happy_path: {} } }));
    await fireEvent.click(screen.getByRole("button", { name: "Add a case to Mes.login" }));
    await fireEvent.click(screen.getByRole("button", { name: /401 Not signed in/ }));
    expect(s.file().scenarios["happy_path"]!["Mes.login"]).toEqual([{ status: 401, body: { message: "Please sign in again" } }]);
    await waitFor(() => expect(s.onApply).toHaveBeenCalledTimes(1));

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
    await fireEvent.click(screen.getByRole("button", { name: /Every call/ }));
    const body = screen.getByRole("textbox", { name: "What it sends" });
    await fireEvent.input(body, { target: { value: '{"operatorId": ' } });
    expect(screen.getByRole("alert").textContent).toContain("This is not right yet");
    expect(s.file().scenarios["a"]!["Mes.login"]![0]!.body).toEqual({ operatorId: "1" });
    await fireEvent.input(body, { target: { value: "Unknown badge" } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(s.file().scenarios["a"]!["Mes.login"]![0]!.body).toBe("Unknown badge");
  });

  it("marks the case that answered, and opens the one the Timeline asks for", async () => {
    const s = setup(JSON.stringify({ scenarios: { a: { "Mes.login": [{ name: "Wrong badge", match: { "body.badge": "BAD*" }, status: 401 }, { status: 200 }] } } }));
    const rule = { scenario: "a", key: "Mes.login", index: 0 };
    await s.show({ focus: rule, calls: [{ id: 1, name: "Mes.login", status: 401, rule }] });
    const first = screen.getByText("Wrong badge").closest("li")!;
    expect(within(first).getByText("Answered")).toBeTruthy();
    expect(within(first).getByRole("button", { name: /Wrong badge/ }).getAttribute("aria-expanded")).toBe("true");
  });

  it("adds a scenario and goes to it", async () => {
    const s = setup(JSON.stringify({ scenarios: { a: {} } }));
    await fireEvent.click(screen.getByRole("button", { name: "Add a scenario" }));
    await fireEvent.click(screen.getByRole("button", { name: /Server is off/ }));
    expect(s.file().scenarios["server_down"]).toEqual({ "Mes.*": [{ fault: "network" }] });
    expect(s.onApply).toHaveBeenCalledTimes(1);
    expect(s.onScenario).toHaveBeenCalledWith("server_down");
  });

  it("shows a damaged file as text", async () => {
    setup("{ nonsense");
    expect(screen.getByRole("alert").textContent).toContain("line.mocks.json has errors");
    await fireEvent.click(screen.getByRole("button", { name: "Show it as text" }));
    expect((screen.getByLabelText("Scenario file") as HTMLTextAreaElement).value).toBe("{ nonsense");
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
