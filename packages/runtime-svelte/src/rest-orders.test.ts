import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { HttpRequestSpec } from "@gembarq/host-bridge";
import type { IrApp } from "@gembarq/ir-types";
import { MockHost, type MockScenarioFile } from "@gembarq/mock-sim";
import { GembarqRuntime } from "@gembarq/runtime-core";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import { GembarqApp } from "./components/index.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const read = (p: string): string => fs.readFileSync(path.join(root, p), "utf8");
const mocks = JSON.parse(read("examples/rest_orders.mocks.json")) as MockScenarioFile;
const golden = read("tests/fixtures/ir/rest_orders.snap");
const ir = JSON.parse(golden.slice(golden.indexOf("\n{") + 1)) as IrApp;

let rt: GembarqRuntime | null = null;
afterEach(() => {
  cleanup();
  rt?.dispose();
});

/** Opens the app; gives the newest request, or the newest one of a method. */
function open(scenario = "normal"): (method?: string) => HttpRequestSpec {
  // Answers come at once, so the test does not wait for the pretend server.
  const host = new MockHost({ scenarioFile: mocks, initialScenario: scenario, schedule: (fn) => queueMicrotask(fn) });
  rt = new GembarqRuntime({ ir, host, config: { orders_url: "http://localhost:8080/api" } });
  rt.start();
  render(GembarqApp, { props: { runtime: rt } });
  return (method) => host.requestHistory.filter((r) => !method || r.method === method).at(-1)!;
}
const sees = (text: string | RegExp): Promise<void> => waitFor(() => expect(screen.getAllByText(text).length).toBeGreaterThan(0), { timeout: 3000 });
const press = (name: string): Promise<unknown> => fireEvent.click(screen.getByRole("button", { name }));
const type = (label: string, value: string): Promise<unknown> => fireEvent.input(screen.getByLabelText(label), { target: { value } });

describe("the REST example (A-64)", () => {
  it("lists, searches and pages through orders", async () => {
    const last = open();
    await sees("WO-1019");
    // A list repeats its name, with the server's own words and names.
    expect(last()).toMatchObject({ method: "GET", path: "/orders", query: { status: ["open", "hold"], page: "1", pageSize: "8" } });
    expect(last().query).not.toHaveProperty("q");
    await sees("Page 1 · 14 orders");
    await press("Next");
    await sees("Page 2 · 14 orders");
    await sees("WO-1006");
    expect((screen.getByRole("button", { name: "Next" }) as HTMLButtonElement).disabled).toBe(true);

    await type("Search", "rush");
    await sees("Page 1 · 1 orders");
    expect(last().query).toMatchObject({ q: "rush", page: "1" });
  });

  it("creates, changes and deletes an order, and the list shows it", async () => {
    const last = open();
    await sees("WO-1019");
    await press("New order");
    await type("Part number", "PCB-555");
    await press("Create order");
    await sees("WO-1020");
    await sees("PCB-555");

    await fireEvent.click(screen.getByText("WO-1020"));
    await sees("Order WO-1020");
    await waitFor(() => expect((screen.getByLabelText("Note") as HTMLInputElement).disabled).toBe(false));
    await type("Note", "Second shift");
    await press("Save");
    await sees("Second shift");
    const patch = last("PATCH");
    // Only the note is new, so only the note is sent.
    expect(patch).toMatchObject({ path: "/orders/WO-1020", headers: { "If-Match": "1" } });
    expect(patch.body).toEqual({ kind: "json", value: { note: "Second shift" } });

    await fireEvent.click(screen.getByText("WO-1020"));
    await waitFor(() => expect((screen.getByRole("button", { name: "Delete order" }) as HTMLButtonElement).disabled).toBe(false));
    await press("Delete order");
    // A popup takes no press in its first moment.
    await waitFor(() => expect((screen.getByRole("button", { name: "Delete" }) as HTMLButtonElement).disabled).toBe(false));
    await press("Delete");
    await sees("WO-1019");
    await waitFor(() => expect(screen.queryByText("PCB-555")).toBeNull());
  });

  it("says what the server said when something is wrong", async () => {
    open();
    await sees("WO-1019");
    await press("New order");
    await type("Part number", "BAD-1");
    await press("Create order");
    await sees("Not created: There is no part with this number");
    cleanup();
    rt!.dispose();

    open("changed_by_somebody_else");
    await sees("WO-1019");
    await fireEvent.click(screen.getByText("WO-1019"));
    await waitFor(() => expect((screen.getByLabelText("Note") as HTMLInputElement).disabled).toBe(false));
    await type("Note", "x");
    await press("Save");
    await sees(/Somebody else changed this order/);
    cleanup();
    rt!.dispose();

    open("server_down");
    await sees("The orders could not be loaded: No connection to the server");
  });
});
