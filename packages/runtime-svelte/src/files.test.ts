import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { IrApp } from "@gembarq/ir-types";
import { MockHost, type MockScenarioFile } from "@gembarq/mock-sim";
import { GembarqRuntime } from "@gembarq/runtime-core";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import { GembarqApp } from "./components/index.js";
import { afterFirstLine, changedText, decodeLog, dialogFilters, matchingFiles, sentence, sizeText } from "./file-tools.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const read = (p: string): string => fs.readFileSync(path.join(root, p), "utf8");
const mocks = JSON.parse(read("examples/log_files.mocks.json")) as MockScenarioFile;

function golden(): IrApp {
  const raw = read("tests/fixtures/ir/log_files.snap");
  return JSON.parse(raw.slice(raw.indexOf("\n{") + 1)) as IrApp;
}

let rt: GembarqRuntime | null = null;
afterEach(() => {
  cleanup();
  rt?.dispose();
});

function run(host = new MockHost({ scenarioFile: mocks })): HTMLElement {
  rt = new GembarqRuntime({ ir: golden(), host });
  rt.start();
  return render(GembarqApp, { props: { runtime: rt } }).container;
}

const names = (el: HTMLElement): string[] => [...el.querySelectorAll(".gembarq-file-name")].map((n) => n.textContent!.trim());

describe("the log files example (A-60)", () => {
  it("finds a log, reads it into the table and shows the text", async () => {
    const el = run();
    await waitFor(() => expect(names(el)).toHaveLength(5));
    await fireEvent.click(screen.getByText("SN-0007.csv"));
    await waitFor(() => expect(screen.getByText("SN-0007.csv: 4 lines")).toBeTruthy());
    expect(screen.getByText("Contact resistance")).toBeTruthy();
    await waitFor(() => expect(el.querySelector(".gembarq-textfile-text")?.textContent).toContain("Tester,TB-03"));

    // Decimal commas and semicolons, from another tester.
    await fireEvent.click(screen.getByText("SN-0101.csv"));
    await waitFor(() => expect(screen.getByText("SN-0101.csv: 2 lines")).toBeTruthy());
    expect(screen.getByText("11.98 V")).toBeTruthy();

    // A file with other columns is told about, and the old table goes.
    await fireEvent.click(screen.getByText("SN-0100.csv"));
    await waitFor(() => expect(el.querySelector(".gembarq-status")?.textContent ?? el.textContent).toMatch(/Time/));
    expect(screen.queryByText("11.98 V")).toBeNull();
  });

  it("searches, goes through the files with the keys, and ticks", async () => {
    const el = run();
    await waitFor(() => expect(names(el)).toHaveLength(5));
    await fireEvent.input(screen.getByLabelText("Search files"), { target: { value: "line2 010" } });
    expect(names(el).map((n) => n.replace(/\s/g, ""))).toEqual(["line2/SN-0101.csv", "line2/SN-0100.csv"]);
    const list = el.querySelector<HTMLElement>('[role="listbox"]')!;
    await fireEvent.keyDown(list, { key: "ArrowDown" });
    expect(el.querySelector('[aria-selected="true"]')?.textContent).toContain("SN-0101.csv");
    await fireEvent.keyDown(list, { key: "End" });
    expect(el.querySelector('[aria-selected="true"]')?.textContent).toContain("SN-0100.csv");
    await fireEvent.keyDown(list, { key: " " });
    await waitFor(() => expect(screen.getByRole("button", { name: "Copy 1 to the archive" })).toBeTruthy());
    await fireEvent.input(screen.getByLabelText("Search files"), { target: { value: "nothing like it" } });
    await fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(names(el)).toHaveLength(5);
  });

  it("copies the ticked files to the archive", async () => {
    const el = run();
    await waitFor(() => expect(names(el)).toHaveLength(5));
    await fireEvent.click(screen.getByLabelText("Tick SN-0006.csv"));
    await fireEvent.click(screen.getByLabelText("Tick tester.log"));
    await fireEvent.click(screen.getByRole("button", { name: "Copy 2 to the archive" }));
    await waitFor(() => expect(screen.getByText("Copied to the archive: 2")).toBeTruthy());
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Copy 0 to the archive" }).disabled).toBe(true);
  });

  it("says what is wrong when the PC has no such folder", async () => {
    const host = new MockHost({ scenarioFile: mocks });
    host.folders.missing.add("tester_logs");
    const el = run(host);
    await waitFor(() => expect(el.querySelector('.gembarq-files [role="alert"]')?.textContent).toMatch(/tester_logs/));
  });
});

describe("rules behind the file widgets", () => {
  it("write sizes, times and sentences for people", () => {
    expect([999, 12_400, 3_250_000, 2_000_000_000].map(sizeText)).toEqual(["999 B", "12 KB", "3.3 MB", "2.0 GB"]);
    const at = (d: number, h: number): number => new Date(2026, 11, d, h, 5).getTime();
    expect([at(14, 8), at(13, 23), at(1, 9)].map((t) => changedText(t, at(14, 10)))).toEqual(["08:05", "Yesterday 23:05", "2026-12-01 09:05"]);
    expect(changedText(undefined, 0)).toBe("");
    expect([sentence("folder not found"), sentence("Why?")]).toEqual(["Folder not found.", "Why?"]);
  });

  it("find files by words and by day", () => {
    const now = new Date(2026, 11, 14, 10).getTime();
    const day = 86_400_000;
    const files = [
      { id: "1", name: "SN-1.csv", size: 1, folder: "line2", modified: now - 1000 },
      { id: "2", name: "SN-2.csv", size: 1, modified: now - 3 * day },
      { id: "3", name: "old.log", size: 1, modified: now - 30 * day },
    ];
    const found = (words: string, period: "all" | "today" | "week"): string => matchingFiles(files, words, period, now).map((f) => f.id).join("");
    expect([found("", "all"), found("LINE2 csv", "all"), found("", "today"), found("sn", "week")]).toEqual(["123", "1", "1", "12"]);
  });

  it("read text that other programs wrote", () => {
    const bytes = (...b: number[]): Uint8Array => new Uint8Array(b);
    expect(decodeLog(bytes(0xff, 0xfe, 0x4f, 0, 0x4b, 0))).toBe("OK");
    expect(decodeLog(bytes(0x31, 0x32, 0x20, 0xb0, 0x43), undefined, "windows-1252")).toBe("12 °C");
    expect(decodeLog(bytes(0xbc, 0xe8, 0xd2, 0xb9), undefined, "windows-874")).toBe("ผ่าน");
    // A piece of a long file can start and end inside a character.
    const thai = new TextEncoder().encode("ผ่าน");
    expect(decodeLog(thai.subarray(1, thai.length - 1), new Uint8Array(), "windows-874")).toBe("่า");
    expect(afterFirstLine("half a line\nwhole")).toBe("whole");
    expect(dialogFilters([".csv", "*.xlsx", ""])).toEqual([{ name: ".csv, .xlsx", extensions: ["csv", "xlsx"] }]);
    expect(dialogFilters([])).toEqual([]);
  });
});
