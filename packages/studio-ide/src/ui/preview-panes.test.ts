import { fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { IrApp } from "@gembarq/ir-types";
import { describe, expect, it, vi } from "vitest";
import type { CallDetail } from "../preview/call-detail.js";
import type { LogRow, PreviewCommand, PreviewStatus, TraceRow } from "../preview/session.js";
import SimulatorPanel from "./SimulatorPanel.svelte";
import Timeline from "./Timeline.svelte";

const snap = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../../tests/fixtures/ir/tool_batch_processor.snap"), "utf8");
const tools = JSON.parse(snap.slice(snap.indexOf("\n{") + 1)) as IrApp;

const base: PreviewStatus = {
  station: "Processor",
  busy: false, languages: ["en"], language: "en",
  scenario: "happy_path",
  scenarios: ["happy_path", "upload_failed"],
  latencyMs: 0, network: "office", paused: false,
  scanTargets: [],
  hotkeys: ["F12"],
  dropZones: ["drop"],
  files: ["batch_ok.csv"],
  streams: [],
  watches: [], folders: [],
  audio: [],
  live: null,
};

describe("SimulatorPanel", () => {
  it("sends commands and selects a file it just added", async () => {
    const sent: PreviewCommand[] = [];
    const run = async (cmd: PreviewCommand) => {
      sent.push(cmd);
      return cmd.kind === "sse" ? "No SSE stream is open." : null;
    };
    const { rerender } = render(SimulatorPanel, { props: { status: base, ir: tools, network: "office" as const, onNetwork: async () => null, scenarios: base.scenarios, scenario: base.scenario, onScenario: async () => null, run } });
    await fireEvent.click(screen.getByRole("button", { name: "F12" }));
    expect(sent.at(-1)).toEqual({ kind: "hotkey", key: "F12" });
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Pressed F12"));

    await fireEvent.input(screen.getByLabelText("New file name"), { target: { value: "batch_2.csv" } });
    await fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(sent.at(-1)).toEqual({ kind: "add_file", name: "batch_2.csv", text: "" }));
    await waitFor(() => expect((screen.getByLabelText("Mock file") as HTMLSelectElement).value).toBe("batch_2.csv"));
    // The status listing the new file arrives later; the choice stays.
    await rerender({ status: { ...base, files: ["batch_ok.csv", "batch_2.csv"] }, ir: tools, network: "office" as const, onNetwork: async () => null, scenarios: base.scenarios, scenario: base.scenario, onScenario: async () => null, run });
    expect((screen.getByLabelText("Mock file") as HTMLSelectElement).value).toBe("batch_2.csv");
    await fireEvent.click(screen.getByRole("button", { name: "Drop" }));
    expect(sent.at(-1)).toEqual({ kind: "drop", names: ["batch_2.csv"] });

    // A typed latency survives status updates until it is sent.
    const latency = screen.getByLabelText("Extra latency (ms)") as HTMLInputElement;
    await fireEvent.input(latency, { target: { value: "1500" } });
    await rerender({ status: { ...base, busy: true }, ir: tools, network: "office" as const, onNetwork: async () => null, scenarios: base.scenarios, scenario: base.scenario, onScenario: async () => null, run });
    expect(latency.value).toBe("1500");
    await fireEvent.change(latency);
    expect(sent.at(-1)).toEqual({ kind: "latency", ms: 1500 });

    // (Changing a <select> is covered in Playwright: happy-dom reports the first option as :checked.)
    await fireEvent.click(screen.getByRole("radio", { name: "Not found" }));
    await fireEvent.click(screen.getByRole("button", { name: "Use for the next call" }));
    expect(sent.at(-1)).toMatchObject({ kind: "force", endpoint: "Tools.upload", rule: { status: 404 } });
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Next call of Tools.upload: Not found"));
    await fireEvent.click(screen.getByRole("radio", { name: "Too slow" }));
    await fireEvent.click(screen.getByRole("button", { name: "Use for the next call" }));
    expect(sent.at(-1)).toMatchObject({ kind: "force", endpoint: "Tools.upload", rule: { fault: "timeout" } });
  });
});

describe("SimulatorPanel of a small app (A-53)", () => {
  it("shows only what the app uses and keeps the rest folded", () => {
    const none: PreviewStatus = { ...base, scenarios: [], scenario: "", hotkeys: [], dropZones: [], files: [] };
    render(SimulatorPanel, { props: { status: none, ir: null, network: "office", onNetwork: async () => null, scenarios: [], scenario: null, onScenario: async () => null, run: async () => null } });
    expect(screen.getByText(/Press the buttons on the screen/)).toBeTruthy();
    const more = screen.getByText("More to try").closest("details")!;
    expect(more.open).toBe(false);
    expect(screen.getByText("Scan a code").closest("details")).toBe(more);
  });
});

describe("Timeline", () => {
  it("shows the log by default and adds the engine's rows on request, in time order", async () => {
    const trace: TraceRow[] = [
      { seq: 0, t: 0, source: "runtime", kind: "trigger", detail: "scanner.scan" },
      { seq: 1, t: 5, source: "runtime", kind: "policy:dropped", detail: "submit busy" },
      { seq: 2, t: 9, source: "mock", kind: "mock:aborted", detail: "Mes.scan" },
    ];
    const logs: LogRow[] = [
      { seq: 0, t: 1, level: "info", category: "event", msg: "Ignored while still busy: submit", fields: { event: "submit" } },
      { seq: 1, t: 2, level: "debug", category: "event", msg: "Event started: scan", fields: {} },
    ];
    const jumps: string[] = [];
    render(Timeline, {
      props: { logs, trace, onClear: () => {}, logTarget: (r: LogRow) => (r.fields["event"] ? "station:S/events/submit" : null), onJump: (p: string) => jumps.push(p) },
    });
    const list = screen.getByTestId("timeline");
    // Info and up, no engine rows.
    expect(list.querySelectorAll("li.row")).toHaveLength(1);
    await fireEvent.click(screen.getByRole("button", { name: /Ignored while still busy/ }));
    expect(jumps).toEqual(["station:S/events/submit"]);
    await fireEvent.click(screen.getByLabelText("Show engine details"));
    const rows = [...list.querySelectorAll("li.row")];
    expect(rows.map((r) => r.getAttribute("data-kind") ?? r.getAttribute("data-level"))).toEqual(["trigger", "info", "policy:dropped", "mock:aborted"]);
    expect(list.querySelector('[data-kind="policy:dropped"]')?.classList.contains("warn")).toBe(true);
    expect(list.querySelector('[data-kind="mock:aborted"]')?.classList.contains("teardown")).toBe(true);
    await fireEvent.input(screen.getByLabelText("Filter timeline"), { target: { value: "dropped" } });
    expect(list.querySelectorAll("li.row")).toHaveLength(1);
  });

  it("opens a call to show what was sent and what came back (A-50)", async () => {
    const logs: LogRow[] = [{ seq: 0, t: 1, level: "info", category: "api", msg: "Mes.login answered 200 in 0 ms", fields: { api: "Mes" }, call: 3 }];
    const calls: CallDetail[] = [
      { id: 3, name: "Mes.login", method: "POST", path: "/login", headers: [], signIn: "mes", sent: '{ "badge": "7" }', status: 200, answer: '{ "name": "Ann" }', tries: 1, sample: true },
    ];
    const jumps: string[] = [];
    let copied = "";
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: async (t: string) => void (copied = t) } });
    render(Timeline, { props: { logs, trace: [], calls, onClear: () => {}, logTarget: () => "api:Mes/login", onJump: (p: string) => jumps.push(p) } });
    const line = screen.getByRole("button", { name: /Mes\.login answered 200/ });
    await fireEvent.click(line);
    const box = screen.getByRole("group", { name: "What Mes.login sent and got back" });
    expect(within(box).getByText("badge").parentElement!.textContent).toContain("7");
    expect(within(box).getByText("name").parentElement!.textContent).toContain("Ann");
    expect(box.textContent).toContain("Made up by Preview");
    await fireEvent.click(screen.getByRole("button", { name: "Show in the editor" }));
    expect(jumps).toEqual(["api:Mes/login"]);
    // Copying the list leaves the contents out.
    await fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    vi.unstubAllGlobals();
    expect(copied).toContain("Mes.login answered 200");
    expect(copied).not.toContain("Ann");
    await fireEvent.click(line);
    expect(screen.queryByRole("group", { name: /sent and got back/ })).toBeNull();
  });
});
