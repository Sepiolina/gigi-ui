import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalEngineClient } from "../engine/client.js";
import { MemoryStudioHost } from "../host.js";
import { loadWasm, memoryStorage, readRepoFile, wasmAvailable } from "../test-utils.js";
import { logText } from "../model/trace-link.js";
import type { StudioApi } from "./api.js";
import { LANGUAGE_KEY, loadLanguage, showLanguage } from "./language.svelte.js";
import Studio from "./Studio.svelte";

const PATH = "/w/count_boxes.gembarq";
const source = readRepoFile("examples/count_boxes.gembarq");

async function mount(): Promise<StudioApi> {
  let api: StudioApi | undefined;
  render(Studio, { props: { host: new MemoryStudioHost({ [PATH]: source }), engine: new LocalEngineClient(loadWasm()), onReady: (a: StudioApi) => (api = a) } });
  await waitFor(() => expect(api).toBeDefined());
  return api!;
}
/** Picks a language where `within` is: the welcome screen, or the menu of Studio's looks. */
const pick = (name: string): Promise<boolean> => fireEvent.click(within(screen.getByTestId("studio-language")).getByRole("radio", { name }));

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  return () => vi.unstubAllGlobals();
});
afterEach(async () => {
  cleanup();
  await showLanguage("en");
});

describe.runIf(wasmAvailable)("the language of Studio (A-69)", () => {
  it("is English until somebody picks another, and is kept", async () => {
    await mount();
    expect(loadLanguage()).toBe("en");
    expect(screen.getByRole("button", { name: /New project…/ })).toBeTruthy();
    await pick("ไทย");
    await screen.findByRole("button", { name: /โปรเจกต์ใหม่…/ });
    expect(screen.queryByRole("button", { name: /New project…/ })).toBeNull();
    expect(document.documentElement.lang).toBe("th");
    expect(localStorage.getItem(LANGUAGE_KEY)).toBe("th");
    await pick("English");
    await screen.findByRole("button", { name: /New project…/ });
    expect(loadLanguage()).toBe("en");
  });

  it("changes the words of an open app, and nothing in it", async () => {
    const api = await mount();
    await api.open({ path: PATH, name: "count_boxes.gembarq", text: source });
    const words = (): string | undefined => api.store!.snapshot.view.stations[0]!.events[0]!.triggerWords;
    expect(words()).toBe("When the count good button is pressed");
    await showLanguage("th");
    await waitFor(() => expect(words()).toBe("เมื่อกดปุ่ม count good"));
    expect(screen.getAllByText("เมื่อกดปุ่ม count good").length).toBeGreaterThan(0);
    expect(api.store!.text).toBe(source);
    expect(api.store!.canUndo).toBe(false);
    await showLanguage("en");
    await waitFor(() => expect(words()).toBe("When the count good button is pressed"));
  });

  it("names a mistake in the language that is on, also for a file opened later", async () => {
    await showLanguage("th");
    const api = await mount();
    await api.open({ path: PATH, name: "count_boxes.gembarq", text: source.replace("good: Int = 0", "good: Int = zero") });
    await waitFor(() => expect(api.store!.snapshot.diagnostics.length).toBeGreaterThan(0));
    // The compiler itself stays English: its messages also go to a terminal.
    expect(api.store!.snapshot.diagnostics[0]!.message).toMatch(/^[ -~]+$/);
    await fireEvent.click(screen.getByRole("button", { name: /^ปัญหา/ }));
    await waitFor(() => expect(document.querySelector(".problems .msg")?.textContent).toMatch(/[\u0e00-\u0e7f]/));
  });

  it("translates what the runtime writes to the log, and not what the app writes", async () => {
    await showLanguage("th");
    const line = (category: "app" | "screen" | "event", msg: string): string => logText(null, { category, msg, fields: {} });
    expect(line("screen", "Screen opened: Counting")).toBe("เปิดหน้าจอ: Counting");
    expect(line("event", "Alert closed: “Hold it” was pressed")).toBe("ปิดการเตือน: กด “Hold it”");
    expect(line("app", "App started")).toBe("App started");
  });
});
