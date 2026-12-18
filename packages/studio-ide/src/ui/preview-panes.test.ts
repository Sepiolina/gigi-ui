import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { describe, expect, it } from "vitest";
import type { PreviewCommand, PreviewStatus, TraceRow } from "../preview/session.js";
import SimulatorPanel from "./SimulatorPanel.svelte";
import TraceViewer from "./TraceViewer.svelte";

const base: PreviewStatus = {
  station: "Processor",
  busy: false,
  scenario: "happy_path",
  scenarios: ["happy_path", "upload_failed"],
  latencyMs: 0,
  scanTargets: [],
  hotkeys: ["F12"],
  dropZones: ["drop"],
  files: ["batch_ok.csv"],
  streams: [],
  watches: [],
  audio: [],
};

describe("SimulatorPanel", () => {
  it("sends commands and selects a file it just added", async () => {
    const sent: PreviewCommand[] = [];
    const run = async (cmd: PreviewCommand) => {
      sent.push(cmd);
      return cmd.kind === "sse" ? "No SSE stream is open." : null;
    };
    const { rerender } = render(SimulatorPanel, { props: { status: base, endpoints: ["Tools.upload"], run } });
    await fireEvent.click(screen.getByRole("button", { name: "F12" }));
    expect(sent.at(-1)).toEqual({ kind: "hotkey", key: "F12" });
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Pressed F12"));

    await fireEvent.input(screen.getByLabelText("New file name"), { target: { value: "batch_2.csv" } });
    await fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(sent.at(-1)).toEqual({ kind: "add_file", name: "batch_2.csv", text: "" }));
    await waitFor(() => expect((screen.getByLabelText("Mock file") as HTMLSelectElement).value).toBe("batch_2.csv"));
    // The status listing the new file arrives later; the choice stays.
    await rerender({ status: { ...base, files: ["batch_ok.csv", "batch_2.csv"] }, endpoints: ["Tools.upload"], run });
    expect((screen.getByLabelText("Mock file") as HTMLSelectElement).value).toBe("batch_2.csv");
    await fireEvent.click(screen.getByRole("button", { name: "Drop" }));
    expect(sent.at(-1)).toEqual({ kind: "drop", names: ["batch_2.csv"] });

    // A typed latency survives status updates until it is sent.
    const latency = screen.getByLabelText("Extra latency (ms)") as HTMLInputElement;
    await fireEvent.input(latency, { target: { value: "1500" } });
    await rerender({ status: { ...base, busy: true }, endpoints: ["Tools.upload"], run });
    expect(latency.value).toBe("1500");
    await fireEvent.change(latency);
    expect(sent.at(-1)).toEqual({ kind: "latency", ms: 1500 });

    // (Changing a <select> is covered in Playwright: happy-dom reports the first option as :checked.)
    await fireEvent.click(screen.getByRole("button", { name: "Force" }));
    expect(sent.at(-1)).toEqual({ kind: "force", endpoint: "Tools.upload", rule: { status: 500 } });
  });
});

describe("TraceViewer", () => {
  it("filters rows and marks policy decisions and teardown", async () => {
    const rows: TraceRow[] = [
      { seq: 0, t: 0, source: "runtime", kind: "trigger", detail: "scanner.scan" },
      { seq: 1, t: 5, source: "runtime", kind: "policy:dropped", detail: "submit busy" },
      { seq: 2, t: 9, source: "mock", kind: "mock:aborted", detail: "Mes.scan" },
    ];
    render(TraceViewer, { props: { rows, onClear: () => {} } });
    const list = screen.getByTestId("trace");
    expect(list.querySelectorAll("li.row")).toHaveLength(3);
    expect(list.querySelector('[data-kind="policy:dropped"]')?.classList.contains("warn")).toBe(true);
    expect(list.querySelector('[data-kind="mock:aborted"]')?.classList.contains("teardown")).toBe(true);
    await fireEvent.input(screen.getByLabelText("Filter trace"), { target: { value: "dropped" } });
    expect(list.querySelectorAll("li.row")).toHaveLength(1);
    await fireEvent.input(screen.getByLabelText("Filter trace"), { target: { value: "" } });
    await fireEvent.click(screen.getByLabelText("Simulator"));
    expect(list.querySelectorAll("li.row")).toHaveLength(2);
  });
});
