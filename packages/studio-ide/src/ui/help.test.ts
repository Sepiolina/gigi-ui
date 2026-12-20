import { fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LocalEngineClient } from "../engine/client.js";
import { MemoryStudioHost } from "../host.js";
import { loadWasm, memoryStorage, readRepoFile, wasmAvailable } from "../test-utils.js";
import type { StudioApi, StudioExample } from "./api.js";
import Studio from "./Studio.svelte";

const examples: StudioExample[] = [
  {
    id: "mes_station_rest",
    title: "MES station (REST)",
    blurb: "REST station",
    load: async () => ({
      source: readRepoFile("examples/mes_station_rest.gembarq"),
      mocks: readRepoFile("examples/mes_station_rest.mocks.json"),
    }),
  },
];

async function mount(host: MemoryStudioHost) {
  let api: StudioApi | undefined;
  render(Studio, {
    props: { host, engine: new LocalEngineClient(loadWasm()), examples, version: "1.2.3", onReady: (a: StudioApi) => (api = a) },
  });
  await waitFor(() => expect(api).toBeDefined());
  return api!;
}

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  return () => vi.unstubAllGlobals();
});

describe.runIf(wasmAvailable)("help, guides and signing setup (A-34)", () => {
  it("opens the Help menu with F1 and moves through it with the keyboard", async () => {
    const host = new MemoryStudioHost();
    await mount(host);
    await fireEvent.keyDown(window, { key: "F1" });
    const menu = await screen.findByRole("menu", { name: "Help" });
    const items = within(menu).getAllByRole("menuitem");
    expect(items.map((i) => i.textContent)).toEqual(
      expect.arrayContaining([expect.stringContaining("Build your first station"), expect.stringContaining("Set up signing…")]),
    );
    await waitFor(() => expect(document.activeElement).toBe(items[0]));
    await fireEvent.keyDown(menu, { key: "ArrowUp" });
    expect(document.activeElement?.textContent).toContain("About Gembarq Studio");
    await fireEvent.keyDown(menu, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Help" }));

    await fireEvent.click(screen.getByRole("button", { name: "Help" }));
    await fireEvent.click(within(screen.getByRole("menu")).getByRole("menuitem", { name: /About Gembarq Studio/ }));
    const about = await screen.findByRole("dialog", { name: "Gembarq Studio" });
    expect(about.textContent).toContain("version 1.2.3");
    expect(about.textContent).toContain(".config/gembarq/keys");
  });

  it("runs a guide that ticks steps off as the author works", async () => {
    const host = new MemoryStudioHost();
    const api = await mount(host);
    await fireEvent.click(within(screen.getByRole("list", { name: "Learn step by step" })).getByRole("button", { name: /Build your first station/ }));
    const panel = await screen.findByRole("complementary", { name: "Build your first station" });
    expect(within(panel).getByText(/Guide · 0 of 6/)).toBeTruthy();
    expect(within(panel).getByRole("button", { name: /Start a project/ }).getAttribute("aria-current")).toBe("step");

    // The step's button does the step; the new project dialog's "Start without a folder" opens an app.
    await fireEvent.click(within(panel).getByRole("button", { name: "New project…" }));
    const dialog = await screen.findByRole("dialog", { name: "New project" });
    await fireEvent.click(within(dialog).getByRole("button", { name: "Start without a folder" }));
    await waitFor(() => expect(api.store).not.toBeNull());
    await waitFor(() => expect(within(panel).getByText(/Guide · 1 of 6/)).toBeTruthy());
    expect(within(panel).getByRole("button", { name: /Add a working screen/ }).getAttribute("aria-current")).toBe("step");

    // Add a screen from the guide: the template dialog opens, and the step ticks itself.
    await fireEvent.click(within(panel).getByRole("button", { name: "Add a screen…" }));
    const templates = await screen.findByRole("dialog", { name: "Add a screen" });
    await fireEvent.click(within(templates).getAllByRole("button", { name: /List \+ detail/ })[0]!);
    await waitFor(() => expect(within(panel).getByRole("button", { name: /Add a working screen \(done\)/ })).toBeTruthy());

    // A step can be ticked by hand, and progress survives closing the guide.
    await fireEvent.click(within(panel).getByRole("button", { name: /Try it/ }));
    await fireEvent.click(within(panel).getByRole("button", { name: "Open Preview" }));
    await waitFor(() => expect(within(panel).getByRole("button", { name: /Try it \(done\)/ })).toBeTruthy());
    await fireEvent.click(within(panel).getByRole("button", { name: /Save and commit/ }));
    await fireEvent.click(within(panel).getByRole("button", { name: "Mark as done" }));
    expect(JSON.parse(localStorage.getItem("gembarq.studio.guide:first_station") ?? "[]")).toContain("save");
    await fireEvent.click(within(panel).getByRole("button", { name: "Close the guide" }));
    expect(screen.queryByRole("complementary", { name: "Build your first station" })).toBeNull();
  });

  it("creates a key, writes the station trust file and returns to Publish", async () => {
    const host = new MemoryStudioHost();
    host.keys = [];
    const api = await mount(host);
    await api.open({ path: "/w/app.gembarq", name: "app.gembarq", text: readRepoFile("examples/mes_station_rest.gembarq") });
    await waitFor(() => expect(api.store).not.toBeNull());

    await fireEvent.click(screen.getByRole("button", { name: /Publish…/ }));
    const publish = await screen.findByRole("dialog", { name: /Publish/ });
    expect(publish.textContent).toMatch(/No signing key yet/);
    await fireEvent.click(within(publish).getByRole("button", { name: "Set up signing…" }));

    const setup = await screen.findByRole("dialog", { name: "Set up signing" });
    expect(screen.queryByRole("dialog", { name: /Publish/ })).toBeNull();
    const name = within(setup).getByLabelText("New key name") as HTMLInputElement;
    expect(name.value).toBe("dev");
    await fireEvent.input(name, { target: { value: "Line 7" } });
    expect(within(setup).getByRole("button", { name: "Create key" }).hasAttribute("disabled")).toBe(true);
    await fireEvent.input(name, { target: { value: "line7" } });
    await fireEvent.click(within(setup).getByRole("button", { name: "Create key" }));
    await waitFor(() => expect(within(setup).getByRole("status").textContent).toContain("line7"));
    const keyId = host.keys[0]!.keyId;
    expect(within(setup).getByRole("status").textContent).toContain(keyId);

    await fireEvent.click(within(setup).getByRole("button", { name: "Next" }));
    expect(within(setup).getByLabelText("station.toml [trust]").textContent).toContain(`keys     = ["${keyId}"]`);
    expect(within(setup).getByLabelText("trusted_keys.toml").textContent).toContain(keyId);
    host.nextFolder = "/media/usb";
    await fireEvent.click(within(setup).getByRole("button", { name: /Save trusted_keys.toml/ }));
    await waitFor(() => expect(within(setup).getByText(/Added the key to/)).toBeTruthy());
    expect(host.trustFiles.get("/media/usb")).toEqual([keyId]);

    await fireEvent.click(within(setup).getByRole("button", { name: "Next" }));
    expect(within(setup).getByRole("region", { name: "Publish and check" }).textContent).toMatch(/not trusted/);
    await fireEvent.click(within(setup).getByRole("button", { name: /Publish…/ }));
    const again = await screen.findByRole("dialog", { name: /Publish/ });
    await waitFor(() => expect((within(again).getByLabelText("Signing key") as HTMLSelectElement).value).toBe("line7"));
  });

  it("shows the command-line steps where keys cannot be managed", async () => {
    const host = new MemoryStudioHost();
    Object.assign(host, { createSigningKey: undefined, keyTrust: undefined });
    await mount(host);
    await fireEvent.keyDown(window, { key: "F1" });
    await fireEvent.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: /Set up signing/ }));
    const setup = await screen.findByRole("dialog", { name: "Set up signing" });
    expect(within(setup).getByRole("region", { name: "Signing from the command line" }).textContent).toContain("gembarq-c keygen --name dev");
  });
});
