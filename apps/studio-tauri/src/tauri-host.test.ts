import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { afterEach, describe, expect, it } from "vitest";
import { TauriStudioHost } from "./tauri-host.js";

afterEach(() => clearMocks());

describe("TauriStudioHost", () => {
  it("maps calls onto gigi-studio commands", async () => {
    const calls: Array<[string, unknown]> = [];
    mockIPC((cmd, args) => {
      calls.push([cmd, args]);
      switch (cmd) {
        case "plugin:gigi-studio|initial_file":
          return { path: "/w/app.gigiui", name: "app.gigiui", text: "x", hash: "h0" };
        case "plugin:gigi-studio|save":
          return (args as { expectedHash: string }).expectedHash === "h0"
            ? { ok: true, hash: "h1" }
            : { ok: false, conflict: true, diskText: "y", diskHash: "h2" };
        default:
          return null;
      }
    });
    const host = new TauriStudioHost();
    const f = await host.initialFile();
    expect(f?.name).toBe("app.gigiui");
    expect(await host.save("/w/app.gigiui", "z", "h0")).toEqual({ ok: true, hash: "h1" });
    expect(await host.save("/w/app.gigiui", "z", "old")).toMatchObject({ conflict: true, diskText: "y" });
    expect(calls[1]).toEqual(["plugin:gigi-studio|save", { path: "/w/app.gigiui", text: "z", expectedHash: "h0" }]);
  });

  it("reports save errors instead of throwing", async () => {
    mockIPC(() => {
      throw new Error("disk full");
    });
    const res = await new TauriStudioHost().save("/w/a.gigiui", "x");
    expect(res.ok).toBe(false);
    if (!res.ok && !res.conflict) expect(res.message).toContain("disk full");
  });

  it("starts and stops the watcher", async () => {
    const calls: string[] = [];
    mockIPC((cmd) => {
      calls.push(cmd);
      return null;
    });
    const stop = new TauriStudioHost().watch("/w/a.gigiui", () => {});
    await new Promise((r) => setTimeout(r, 0));
    stop();
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toEqual(["plugin:gigi-studio|watch", "plugin:gigi-studio|unwatch"]);
  });

  it("maps scenario files and Publish onto gigi-studio commands", async () => {
    const calls: Array<[string, unknown]> = [];
    mockIPC((cmd, args) => {
      calls.push([cmd, args]);
      if (cmd === "plugin:gigi-studio|publish") throw new Error("no such folder");
      if (cmd === "plugin:gigi-studio|signing_keys") return [{ name: "dev", keyId: "dev:00" }];
      return null;
    });
    const host = new TauriStudioHost();
    expect(await host.readCompanion("/w/a.gigiui", "a.mocks.json")).toBeNull();
    expect(await host.signingKeys()).toEqual([{ name: "dev", keyId: "dev:00" }]);
    const req = {
      source: "x",
      sourceName: "a.gigiui",
      name: "a",
      target: { kind: "lan" as const, dir: "/share" },
      sequence: null,
      key: "dev",
      includeSource: true,
    };
    expect(await host.publish(req)).toEqual({ ok: false, message: "Error: no such folder" });
    expect(calls.map((c) => c[0])).toEqual([
      "plugin:gigi-studio|read_companion",
      "plugin:gigi-studio|signing_keys",
      "plugin:gigi-studio|publish",
    ]);
    expect(calls[0]![1]).toEqual({ sourcePath: "/w/a.gigiui", fileName: "a.mocks.json" });
    expect(calls[2]![1]).toEqual({ req });
  });
});
