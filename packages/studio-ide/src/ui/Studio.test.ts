import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeEngine } from "../document/fake-engine.js";
import { LocalEngineClient } from "../engine/client.js";
import { MemoryStudioHost } from "../host.js";
import { loadWasm, readRepoFile, wasmAvailable } from "../test-utils.js";
import type { StudioApi } from "./api.js";
import Studio from "./Studio.svelte";

async function mount(host: MemoryStudioHost, engine = new LocalEngineClient(loadWasm())) {
  let api: StudioApi | undefined;
  const titles: string[] = [];
  render(Studio, { props: { host, engine, onReady: (a: StudioApi) => (api = a), onTitle: (t: string) => titles.push(t) } });
  await waitFor(() => expect(api).toBeDefined());
  return { api: api!, titles };
}

// Node 25+ defines its own `localStorage` global (undefined without --localstorage-file), which can
// shadow the DOM environment's; each test gets a fresh in-memory one.
function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  return () => vi.unstubAllGlobals();
});

describe("Studio shell", () => {
  it("starts empty and opens a file from the dialog", async () => {
    const host = new MemoryStudioHost({ "a.gembarq": "hello" });
    const { api } = await mount(host, new FakeEngine() as never);
    expect(screen.getByText(/Open a/)).toBeTruthy();
    host.nextDialogPath = "a.gembarq";
    await fireEvent.click(screen.getAllByRole("button", { name: "Open…" })[0]!);
    await waitFor(() => expect(api.store?.text).toBe("hello"));
    expect(screen.getByLabelText("Text view").textContent).toContain("hello");
  });
});

describe.runIf(wasmAvailable)("Studio shell with the engine", () => {
  const src = readRepoFile("examples/mes_station_rest.gembarq");

  it("edits a widget prop in the Inspector: the text diff touches one line", async () => {
    const host = new MemoryStudioHost({ "mes.gembarq": src }, "mes.gembarq");
    const { api, titles } = await mount(host);
    await waitFor(() => expect(screen.getByRole("tree")).toBeTruthy());
    await fireEvent.click(screen.getByRole("button", { name: "Button #sign_in" }));
    const input = (await screen.findByLabelText("text")) as HTMLInputElement;
    expect(input.value).toBe('"Start shift"');
    await fireEvent.input(input, { target: { value: '"เริ่มกะ"' } });
    await fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(api.store?.text).toContain('"เริ่มกะ"'));
    const before = src.split("\n");
    const after = api.store!.text.split("\n");
    expect(after).toHaveLength(before.length);
    expect(after.filter((l, i) => l !== before[i])).toHaveLength(1);
    await waitFor(() => expect(titles.at(-1)).toBe("● mes.gembarq — Gembarq Studio"));

    // Invalid expressions are refused by the engine and shown inline.
    await fireEvent.input(input, { target: { value: '"unterminated' } });
    await fireEvent.keyDown(input, { key: "Enter" });
    expect(await screen.findByRole("alert")).toBeTruthy();

    // Save writes the file; the title loses its dirty marker.
    expect(await api.save()).toBe(true);
    expect(host.files.get("mes.gembarq")).toBe(api.store!.text);
    await waitFor(() => expect(titles.at(-1)).toBe("mes.gembarq — Gembarq Studio"));
  });

  it("adds a global field with writable_by", async () => {
    const host = new MemoryStudioHost({ "mes.gembarq": src }, "mes.gembarq");
    const { api } = await mount(host);
    await screen.findByRole("tree");
    await fireEvent.input(screen.getByLabelText("Field name"), { target: { value: "shift_no" } });
    await fireEvent.input(screen.getByLabelText("Field type"), { target: { value: "Int" } });
    await fireEvent.input(screen.getByLabelText("Initial value"), { target: { value: "0" } });
    await fireEvent.click(screen.getByLabelText("writable_by"));
    await fireEvent.click(screen.getByLabelText("Login"));
    await fireEvent.click(screen.getByRole("button", { name: "Add field" }));
    await waitFor(() => expect(api.store?.text).toMatch(/shift_no: Int = 0 writable_by \[Login\]/));
  });

  it("reloads external changes when clean and asks when dirty", async () => {
    const host = new MemoryStudioHost({ "mes.gembarq": src }, "mes.gembarq");
    const { api } = await mount(host);
    await screen.findByRole("tree");
    host.externalWrite("mes.gembarq", "// from git\n" + src);
    await waitFor(() => expect(api.store?.text).toBe("// from git\n" + src));
    await waitFor(() => expect(api.store?.dirty).toBe(false));

    api.store!.editorChange([{ from: 0, to: 0, insert: "// mine\n" }]);
    host.externalWrite("mes.gembarq", src);
    expect(await screen.findByText(/changed on disk\./)).toBeTruthy();
    // Saving now would overwrite the newer disk file: refused as a conflict.
    expect(await api.save()).toBe(false);
    await fireEvent.click(screen.getByRole("button", { name: "Keep mine" }));
    expect(await api.save()).toBe(true);
    expect(host.files.get("mes.gembarq")).toBe("// mine\n// from git\n" + src);
  });

  it("shows the read-only banner while the text has syntax errors", async () => {
    const host = new MemoryStudioHost({ "mes.gembarq": src + "\nstation {{\n" }, "mes.gembarq");
    await mount(host);
    expect(await screen.findByText(/Text has errors/)).toBeTruthy();
    expect(screen.getByText("Read-only: the text has errors.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Add field" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("hides and resizes panels from the keyboard and remembers the layout", async () => {
    const host = new MemoryStudioHost({ "mes.gembarq": src }, "mes.gembarq");
    await mount(host);
    const tree = await screen.findByRole("tree");
    const left = tree.closest(".side") as HTMLElement;
    const inspector = screen.getByRole("complementary", { name: "Inspector" }).closest(".side") as HTMLElement;
    const text = screen.getByLabelText("Text view");
    expect(left.hidden).toBe(false);
    expect(inspector.hidden).toBe(false);
    expect((text.closest(".bottom-panel") as HTMLElement).hidden).toBe(false);

    await fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    await waitFor(() => expect(left.hidden).toBe(true));
    await fireEvent.keyDown(window, { key: "b", ctrlKey: true, altKey: true });
    await waitFor(() => expect(inspector.hidden).toBe(true));
    await fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    await waitFor(() => expect((text.closest(".bottom-panel") as HTMLElement).hidden).toBe(true));
    expect(screen.getByRole("radio", { name: "Design" }).getAttribute("aria-checked")).toBe("true");

    // Arrow keys on the outline's edge resize it.
    await fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    const handle = screen.getByRole("separator", { name: "Resize outline" });
    await fireEvent.keyDown(handle, { key: "ArrowRight" });
    await waitFor(() => expect(handle.getAttribute("aria-valuenow")).toBe("256"));

    const saved = JSON.parse(localStorage.getItem("gembarq.studio.layout.v1") ?? "{}");
    expect(saved).toMatchObject({ leftOpen: true, rightOpen: false, bottomOpen: false, leftWidth: 256 });
  });

  it("shows problems in the bottom panel from the status bar", async () => {
    const host = new MemoryStudioHost({ "mes.gembarq": src + "\nstation {{\n" }, "mes.gembarq");
    await mount(host);
    await screen.findByText(/Text has errors/);
    const status = screen.getByRole("button", { name: /^Problems: [1-9]\d* errors/ });
    expect(screen.queryByRole("region", { name: "Problems" })).toBeNull();
    await fireEvent.click(status);
    expect((await screen.findByRole("region", { name: "Problems" })).textContent).toContain("syntax");
    expect(screen.getByLabelText("Text view").hidden).toBe(true);
    await fireEvent.click(screen.getByRole("radio", { name: "Split" }));
    await waitFor(() => expect(screen.getByLabelText("Text view").hidden).toBe(false));
  });
});
