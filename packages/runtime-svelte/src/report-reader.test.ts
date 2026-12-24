import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { IrApp } from "@gembarq/ir-types";
import { MockHost, type MockScenarioFile } from "@gembarq/mock-sim";
import { GembarqRuntime } from "@gembarq/runtime-core";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import { GembarqApp } from "./components/index.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const read = (p: string): string => fs.readFileSync(path.join(root, p), "utf8");
const mocks = JSON.parse(read("examples/report_reader.mocks.json")) as MockScenarioFile;

let rt: GembarqRuntime | null = null;
afterEach(() => {
  cleanup();
  rt?.dispose();
});

describe("the report reader example (A-62)", () => {
  it("pulls the serial number, the steps and the error codes out of a report", async () => {
    const raw = read("tests/fixtures/ir/report_reader.snap");
    rt = new GembarqRuntime({ ir: JSON.parse(raw.slice(raw.indexOf("\n{") + 1)) as IrApp, host: new MockHost({ scenarioFile: mocks }) });
    rt.start();
    const el = render(GembarqApp, { props: { runtime: rt } }).container;
    const pick = async (name: string, says: string): Promise<void> => {
      await waitFor(() => expect(screen.getByText(name)).toBeTruthy());
      await fireEvent.click(screen.getByText(name));
      await waitFor(() => expect(screen.getByText(says)).toBeTruthy());
    };

    await pick("report_0107.txt", "SN-104233 did not pass");
    expect(screen.getByText("2026-12-01 08:15")).toBeTruthy();
    expect(screen.getByText("E-311")).toBeTruthy();
    expect(screen.getByText("Contact resistance")).toBeTruthy();
    expect(screen.getByText("48.1 mOhm")).toBeTruthy();
    expect(el.querySelectorAll("tbody tr[data-row-key], tbody tr").length).toBeGreaterThanOrEqual(4);
    // The viewer marks the line with the code.
    await waitFor(() => expect(el.querySelectorAll('.gembarq-textline[data-marked="true"]')).toHaveLength(1));

    await pick("report_0105.txt", "SN-900001 passed");
    expect(screen.getByText("11.98 V")).toBeTruthy();
    expect(screen.getByText(/sample part/)).toBeTruthy();
    expect(screen.queryByText("48.1 mOhm")).toBeNull();

    await pick("report_0104.txt", "There is no serial number in report_0104.txt");
  });
});
