import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LocalEngineClient } from "../engine/client.js";
import { MemoryStudioHost } from "../host.js";
import { loadWasm, memoryStorage, wasmAvailable } from "../test-utils.js";
import type { StudioApi } from "./api.js";
import Studio from "./Studio.svelte";

// Amendment A-70: a button gets a picture, an icon and a colour, and the app its own look.
const SOURCE = `app "A" version "0.1.0" start S {
  lang = 1
}

station S {
  title = "S"

  layout {
    Grid(cols: 12) {
      Button#go(text: "Go", tone: Tone.Teal)
    }
  }
}
`;
let api: StudioApi;
const text = (): string => api.store?.text ?? "";
const bar = () => within(screen.getByRole("toolbar", { name: /Change this button/ }));

beforeEach(async () => {
  vi.stubGlobal("localStorage", memoryStorage());
  if (wasmAvailable) {
    const host = new MemoryStudioHost({ "/w/a.gembarq": SOURCE }, "/w/a.gembarq");
    render(Studio, { props: { host, engine: new LocalEngineClient(loadWasm()), onReady: (a: StudioApi) => (api = a) } });
    await waitFor(() => expect(api?.store ?? null).not.toBeNull());
    await fireEvent.click(await screen.findByText(/^Button #go/));
    await screen.findByRole("toolbar", { name: /Change this button/ });
  }
  return () => {
    cleanup();
    vi.unstubAllGlobals();
  };
});

describe.runIf(wasmAvailable)("the look of a button (A-70)", () => {
  it("gets an icon that is found by what it means, and loses it again", async () => {
    await fireEvent.click(bar().getByRole("button", { name: "Choose an icon" }));
    await fireEvent.input(await screen.findByLabelText("Find an icon"), { target: { value: "print" } });
    await fireEvent.click(await screen.findByRole("radio", { name: "Print" }));
    await waitFor(() => expect(text()).toContain('icon: "print"'));
    await fireEvent.click(bar().getByRole("button", { name: "Choose an icon" }));
    await fireEvent.click(await screen.findByRole("radio", { name: "No icon" }));
    await waitFor(() => expect(text()).not.toContain("icon:"));
  });

  it("gets a colour of its own in place of the ready one", async () => {
    await fireEvent.click(bar().getByRole("button", { name: "Colour" }));
    const own = await screen.findByRole("radiogroup", { name: "Your own colour" });
    await fireEvent.click(within(own).getByRole("radio", { name: "Sky blue" }));
    await waitFor(() => expect(text()).toContain('color: "#0ea5e9"'));
    expect(text()).not.toContain("tone:");
  });

  it("gives the whole app a main colour and corners, and takes them away again", async () => {
    await fireEvent.click(screen.getByRole("button", { name: "Look" }));
    // The Inspector has the same choices for the app.
    const panel = () => within(document.querySelector<HTMLElement>(".look-panel")!);
    await screen.findAllByRole("radiogroup", { name: "Main colour" });
    await fireEvent.click(panel().getByRole("radio", { name: "Violet" }));
    await waitFor(() => expect(text()).toContain('color = "#7c3aed"'));
    await fireEvent.click(panel().getByRole("radio", { name: "Round" }));
    await waitFor(() => expect(text()).toContain('corners = "round"'));
    await fireEvent.click(panel().getByRole("radio", { name: "As the look" }));
    await waitFor(() => expect(text()).not.toContain("corners"));
    await fireEvent.click(panel().getByRole("radio", { name: "The colour of the look" }));
    await waitFor(() => expect(text()).toBe(SOURCE));
  });
});
