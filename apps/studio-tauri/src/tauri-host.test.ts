import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { afterEach, describe, expect, it } from "vitest";
import { TauriStudioHost } from "./tauri-host.js";

afterEach(() => clearMocks());

describe("TauriStudioHost", () => {
  it("maps calls onto gembarq-studio commands", async () => {
    const calls: Array<[string, unknown]> = [];
    mockIPC((cmd, args) => {
      calls.push([cmd, args]);
      switch (cmd) {
        case "plugin:gembarq-studio|initial_file":
          return { path: "/w/app.gembarq", name: "app.gembarq", text: "x", hash: "h0" };
        case "plugin:gembarq-studio|save":
          return (args as { expectedHash: string }).expectedHash === "h0"
            ? { ok: true, hash: "h1" }
            : { ok: false, conflict: true, diskText: "y", diskHash: "h2" };
        default:
          return null;
      }
    });
    const host = new TauriStudioHost();
    const f = await host.initialFile();
    expect(f?.name).toBe("app.gembarq");
    expect(await host.save("/w/app.gembarq", "z", "h0")).toEqual({ ok: true, hash: "h1" });
    expect(await host.save("/w/app.gembarq", "z", "old")).toMatchObject({ conflict: true, diskText: "y" });
    expect(calls[1]).toEqual(["plugin:gembarq-studio|save", { path: "/w/app.gembarq", text: "z", expectedHash: "h0" }]);
  });

  it("opens recent files by path and creates projects (A-33)", async () => {
    const calls: Array<[string, unknown]> = [];
    mockIPC((cmd, args) => {
      calls.push([cmd, args]);
      return { path: "/p/line/line.gembarq", name: "line.gembarq", text: "x", hash: "h" };
    });
    const host = new TauriStudioHost();
    expect((await host.openPath("/p/line/line.gembarq")).name).toBe("line.gembarq");
    const files = [{ name: "line.gembarq", text: "x" }];
    expect(await host.createProject({ folder: "line", files, main: "line.gembarq" })).toMatchObject({ name: "line.gembarq" });
    expect(calls).toEqual([
      ["plugin:gembarq-studio|open_path", { path: "/p/line/line.gembarq" }],
      ["plugin:gembarq-studio|create_project", { folder: "line", files, main: "line.gembarq" }],
    ]);
  });

  it("reports save errors instead of throwing", async () => {
    mockIPC(() => {
      throw new Error("disk full");
    });
    const res = await new TauriStudioHost().save("/w/a.gembarq", "x");
    expect(res.ok).toBe(false);
    if (!res.ok && !res.conflict) expect(res.message).toContain("disk full");
  });

  it("starts and stops the watcher", async () => {
    const calls: string[] = [];
    mockIPC((cmd) => {
      calls.push(cmd);
      return null;
    });
    const stop = new TauriStudioHost().watch("/w/a.gembarq", () => {});
    await new Promise((r) => setTimeout(r, 0));
    stop();
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toEqual(["plugin:gembarq-studio|watch", "plugin:gembarq-studio|unwatch"]);
  });

  it("maps scenario files and Publish onto gembarq-studio commands", async () => {
    const calls: Array<[string, unknown]> = [];
    mockIPC((cmd, args) => {
      calls.push([cmd, args]);
      if (cmd === "plugin:gembarq-studio|publish") throw new Error("no such folder");
      if (cmd === "plugin:gembarq-studio|signing_keys") return [{ name: "dev", keyId: "dev:00" }];
      return null;
    });
    const host = new TauriStudioHost();
    expect(await host.readCompanion("/w/a.gembarq", "a.mocks.json")).toBeNull();
    expect(await host.signingKeys()).toEqual([{ name: "dev", keyId: "dev:00" }]);
    const req = {
      source: "x",
      sourceName: "a.gembarq",
      name: "a",
      target: { kind: "lan" as const, dir: "/share" },
      sequence: null,
      key: "dev",
      includeSource: true,
    };
    expect(await host.publish(req)).toEqual({ ok: false, message: "Error: no such folder" });
    expect(calls.map((c) => c[0])).toEqual([
      "plugin:gembarq-studio|read_companion",
      "plugin:gembarq-studio|signing_keys",
      "plugin:gembarq-studio|publish",
    ]);
    expect(calls[0]![1]).toEqual({ sourcePath: "/w/a.gembarq", fileName: "a.mocks.json" });
    expect(calls[2]![1]).toEqual({ req });
  });
});
