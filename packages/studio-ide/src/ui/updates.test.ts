import { fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeEngine } from "../document/fake-engine.js";
import { MemoryStudioHost, textHash, type StudioUpdates, type UpdateFailure } from "../host.js";
import { pretendUpdates } from "../model/updates.js";
import { memoryStorage } from "../test-utils.js";
import type { StudioApi } from "./api.js";
import { loadUpdatePrefs, saveUpdatePrefs } from "./prefs.js";
import Studio from "./Studio.svelte";
import { Updates } from "./updates.svelte.js";

const NOTES = "## What's new\n- Tables sort\n\n## Files";

async function mount(updates?: StudioUpdates, version = "1.0.0") {
  const host = new MemoryStudioHost({ "a.gembarq": "hello", "b.gembarq": "other" });
  if (updates) host.updates = updates;
  Object.assign(host, { openPath: async (p: string) => ({ path: p, name: p, text: host.files.get(p)!, hash: textHash(host.files.get(p)!) }) });
  let api: StudioApi | undefined;
  render(Studio, { props: { host, engine: new FakeEngine() as never, version, onReady: (a: StudioApi) => (api = a) } });
  await waitFor(() => expect(api).toBeDefined());
  return { host, api: api! };
}

const press = async (name: string | RegExp): Promise<void> => void (await fireEvent.click(await screen.findByRole("button", { name })));
const help = async (item: RegExp): Promise<void> => {
  await fireEvent.click(screen.getByRole("button", { name: /^Help/ }));
  await fireEvent.click(await screen.findByRole("menuitem", { name: item }));
};

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  return () => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  };
});

describe("updates of Studio (A-77)", () => {
  it("shows nothing about updates where Studio cannot update itself", async () => {
    await mount();
    await fireEvent.click(screen.getByRole("button", { name: "Help" }));
    expect(screen.queryByRole("menuitem", { name: /update/i })).toBeNull();
  });

  it("goes from what is new to a restart, after asking about unsaved changes", async () => {
    const updates = pretendUpdates("1.1.0", NOTES);
    const { api, host } = await mount(updates);
    await api.open({ path: "a.gembarq", name: "a.gembarq", text: "hello", hash: textHash("hello") });
    await help(/Look for updates/);
    const box = await screen.findByRole("dialog", { name: "Gembarq Studio 1.1.0 is here" });
    expect(box.textContent).toContain("You have 1.0.0.");
    expect(within(box).getByRole("region", { name: "What is new" }).textContent).toContain("Tables sort");
    await press("Get the update (10 MB)");
    await screen.findByRole("button", { name: "Restart and update" });

    await api.store!.replaceText("hello!", "Type");
    await press("Restart and update");
    const ask = await screen.findByRole("alertdialog");
    await fireEvent.click(within(ask).getByRole("button", { name: "Cancel" }));
    expect(updates.installs).toBe(0);
    expect(loadUpdatePrefs().pending).toBeNull();
    await press("Restart and update");
    await fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updates.installs).toBe(1));
    expect(host.files.get("a.gembarq")).toBe("hello!");
    expect(loadUpdatePrefs().pending).toEqual({ from: "1.0.0", to: "1.1.0", file: "a.gembarq" });
  });

  it("opens the same app after an update and says how it went", async () => {
    saveUpdatePrefs({ pending: { from: "1.0.0", to: "1.1.0", file: "b.gembarq" } });
    const { api } = await mount(pretendUpdates("1.1.0", ""), "1.1.0");
    expect(api.file?.name).toBe("b.gembarq");
    expect(await screen.findByText("Studio is updated to version 1.1.0.")).toBeTruthy();
    expect(loadUpdatePrefs().pending).toBeNull();
  });

  it("says so when the installer did not finish", async () => {
    saveUpdatePrefs({ pending: { from: "1.0.0", to: "1.1.0", file: "" } });
    await mount(pretendUpdates("1.1.0", ""));
    expect(await screen.findByText("Studio was not updated. It is still version 1.0.0.")).toBeTruthy();
  });

  it("looks by itself, says it once, and keeps a mark on Help", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await mount(pretendUpdates("1.1.0", NOTES));
    expect(screen.queryByText("Gembarq Studio 1.1.0 is here.")).toBeNull();
    await vi.advanceTimersByTimeAsync(3_100);
    expect(screen.getByText("Gembarq Studio 1.1.0 is here.")).toBeTruthy();
    await press("Dismiss");
    expect(loadUpdatePrefs().seen).toBe("1.1.0");
    await vi.advanceTimersByTimeAsync(25 * 3600 * 1000);
    expect(screen.queryByText("Gembarq Studio 1.1.0 is here.")).toBeNull();
    await help(/Update to 1\.1\.0/);
    expect(await screen.findByRole("dialog", { name: "Gembarq Studio 1.1.0 is here" })).toBeTruthy();
  });
});

describe("the steps of an update", () => {
  const failing = (kind: UpdateFailure["kind"], at: "check" | "fetch" | "install"): StudioUpdates => ({ ...pretendUpdates("1.1.0", ""), [at]: () => Promise.reject({ kind, detail: "why" }) });

  it("does not look by itself when that is turned off", async () => {
    vi.useFakeTimers();
    const host = pretendUpdates("1.1.0", "");
    const check = vi.spyOn(host, "check");
    const u = new Updates(host);
    u.set({ auto: false });
    const stop = u.watch(10);
    await vi.advanceTimersByTimeAsync(50 * 3600 * 1000);
    expect(check).not.toHaveBeenCalled();
    u.set({ auto: true });
    await vi.advanceTimersByTimeAsync(24 * 3600 * 1000);
    expect(check).toHaveBeenCalledTimes(1);
    stop();
    await vi.advanceTimersByTimeAsync(50 * 3600 * 1000);
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("is quiet about a failure nobody asked for", async () => {
    const u = new Updates(failing("offline", "check"));
    await u.look(true);
    expect([u.failure, u.step, u.looked]).toEqual([null, "idle", false]);
    await u.look();
    expect(u.failure).toEqual({ kind: "offline", detail: "why" });
  });

  it("can be stopped and started again", async () => {
    const u = new Updates(pretendUpdates("1.1.0", "", 3, 5));
    await u.look();
    const run = u.fetch();
    u.stop();
    await run;
    expect([u.step, u.failure?.kind]).toEqual(["idle", "stopped"]);
    await u.fetch();
    expect([u.step, u.failure, u.bytes]).toEqual(["ready", null, 10 * 1024 * 1024]);
  });

  it("keeps the file when the installer was refused, and fetches a damaged one again", async () => {
    for (const [kind, step] of [["install", "ready"], ["stopped", "ready"], ["damaged", "idle"]] as const) {
      const u = new Updates(failing(kind, "install"));
      await u.look();
      await u.fetch();
      await u.install("1.0.0", "a");
      expect([u.step, u.failure?.kind, u.prefs.pending]).toEqual([step, kind, null]);
    }
  });
});
