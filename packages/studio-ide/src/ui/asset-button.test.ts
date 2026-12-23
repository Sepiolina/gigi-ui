import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LocalEngineClient } from "../engine/client.js";
import { MemoryStudioHost } from "../host.js";
import { loadWasm, memoryStorage, wasmAvailable } from "../test-utils.js";
import type { StudioApi } from "./api.js";
import Studio from "./Studio.svelte";

// Amendment A-56: a PDF is picked, copied into the app's folder and named in `src`.

const SOURCE = `app "A" version "0.1.0" start S {
  lang = 1
}

station S {
  title = "S"

  layout {
    PdfView#wi(src: "old.pdf")
  }
}
`;
const pdf = (name: string, text = "%PDF-1.7"): File => new File([text], name, { type: "application/pdf" });

async function mount(host: MemoryStudioHost): Promise<StudioApi> {
  let api: StudioApi | undefined;
  render(Studio, { props: { host, engine: new LocalEngineClient(loadWasm()), onReady: (a: StudioApi) => (api = a) } });
  await waitFor(() => expect(api?.store ?? null).not.toBeNull());
  return api!;
}

async function pickIn(button: HTMLElement, file: File): Promise<void> {
  await fireEvent.click(button);
  const input = await waitFor(() => {
    const el = document.querySelector<HTMLInputElement>('.asset-panel input[type="file"]');
    expect(el).not.toBeNull();
    return el!;
  });
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await fireEvent.change(input);
}

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  return () => {
    cleanup();
    vi.unstubAllGlobals();
  };
});

describe.runIf(wasmAvailable)("choosing a PDF (A-56)", () => {
  it("adds it to the app's folder from the Inspector and says when one is missing", async () => {
    const host = new MemoryStudioHost({ "/w/a.gembarq": SOURCE }, "/w/a.gembarq");
    const api = await mount(host);
    await fireEvent.click(await screen.findByText(/PDF viewer #wi/));
    expect((await screen.findByText(/old\.pdf is not in the app's assets folder/)).textContent).toBeTruthy();
    const button = document.querySelector<HTMLElement>(".prop .asset-btn")!;
    await pickIn(button, pdf("Lamp {A}.pdf"));
    await waitFor(() => expect(api.store?.text).toContain('src: "Lamp -A-.pdf"'));
    expect(host.assets.has("/w/assets/Lamp -A-.pdf")).toBe(true);
    await waitFor(() => expect(screen.queryByText(/is not in the app's assets folder/)).toBeNull());
  });

  it("keeps the setting when the file is not a PDF", async () => {
    const host = new MemoryStudioHost({ "/w/a.gembarq": SOURCE }, "/w/a.gembarq");
    const api = await mount(host);
    await fireEvent.click(await screen.findByText(/PDF viewer #wi/));
    await screen.findByText(/old\.pdf is not in/);
    await pickIn(document.querySelector<HTMLElement>(".prop .asset-btn")!, pdf("notes.pdf", "hello"));
    expect((await screen.findByRole("alert")).textContent).toBe("notes.pdf is not a PDF file.");
    expect(api.store?.text).toContain('src: "old.pdf"');
    expect(host.assets.size).toBe(0);
  });

  it("writes the files of an app that was not saved yet next to it", async () => {
    const host = new MemoryStudioHost({ "/w/a.gembarq": SOURCE }, "/w/a.gembarq");
    const api = await mount(host);
    await api.open({ path: "", name: "new.gembarq", text: SOURCE });
    await fireEvent.click(await screen.findByText(/PDF viewer #wi/));
    await screen.findByText(/old\.pdf is not in/);
    await pickIn(document.querySelector<HTMLElement>(".prop .asset-btn")!, pdf("a.pdf"));
    await waitFor(() => expect(api.store?.text).toContain('src: "a.pdf"'));
    expect(host.assets.size).toBe(0);
    host.nextDialogPath = "/line/new.gembarq";
    expect(await api.save()).toBe(true);
    expect([...host.assets.keys()]).toEqual(["/line/assets/a.pdf"]);
  });
});
