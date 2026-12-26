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

  it("only asks for updates; what and from where is decided outside the page (A-77)", async () => {
    const calls: Array<[string, unknown]> = [];
    mockIPC((cmd, args) => {
      calls.push([cmd.replace("plugin:gembarq-studio|", ""), args]);
      if (cmd.endsWith("update_install")) return Promise.reject({ kind: "damaged" });
      return cmd.endsWith("update_check") ? { version: "1.1.0", notes: "", published: null, size: 5 } : null;
    });
    const { updates } = new TauriStudioHost();
    expect(await updates.check()).toMatchObject({ version: "1.1.0" });
    await updates.fetch(() => undefined);
    updates.stop();
    await updates.openPage();
    await expect(updates.install()).rejects.toEqual({ kind: "damaged" });
    expect(calls.map(([c]) => c)).toEqual(["update_check", "update_fetch", "update_stop", "update_page", "update_install"]);
    expect(calls.flatMap(([, a]) => Object.keys(a as object))).toEqual(["onProgress"]);
  });

  it("creates signing keys and trust files (A-34)", async () => {
    const calls: Array<[string, unknown]> = [];
    mockIPC((cmd, args) => {
      calls.push([cmd, args]);
      return cmd.endsWith("key_folder") ? "/home/me/.config/gembarq/keys" : { name: "line7", keyId: "dev:0011223344556677" };
    });
    const host = new TauriStudioHost();
    expect(await host.keyFolder()).toBe("/home/me/.config/gembarq/keys");
    expect((await host.createSigningKey("line7")).keyId).toBe("dev:0011223344556677");
    await host.keyTrust("line7");
    await host.saveTrustFile("line7");
    await host.exportFile("map.mmd", "flowchart LR");
    await host.writeDocs("/p/app.gembarq", [{ name: "README.md", text: "# App" }]);
    expect(calls.map(([c, a]) => [c.split("|")[1], a])).toEqual([
      ["key_folder", {}],
      ["create_signing_key", { name: "line7" }],
      ["key_trust", { name: "line7" }],
      ["save_trust_file", { name: "line7" }],
      ["export_file", { suggestedName: "map.mmd", data: Array.from(new TextEncoder().encode("flowchart LR")) }],
      ["write_docs", { sourcePath: "/p/app.gembarq", files: [{ name: "README.md", text: "# App" }] }],
    ]);
  });

  it("adds and reads files of the assets folder as raw bytes (A-56)", async () => {
    const calls: Array<[string, unknown]> = [];
    mockIPC((cmd, args) => {
      calls.push([cmd, args]);
      return cmd.endsWith("read_asset") ? new Uint8Array([1, 2]).buffer : cmd.endsWith("list_assets") ? [{ path: "a.pdf", size: 2 }] : null;
    });
    const host = new TauriStudioHost();
    expect(await host.listAssets("/w/a.gembarq")).toEqual([{ path: "a.pdf", size: 2 }]);
    expect(await host.readAsset("/w/a.gembarq", "a.pdf")).toEqual(new Uint8Array([1, 2]));
    await host.addAsset("/w/a.gembarq", "b.pdf", new Uint8Array([3]));
    expect(calls.map(([c]) => c.split("|")[1])).toEqual(["list_assets", "read_asset", "add_asset"]);
    expect(calls[2]![1]).toEqual(new Uint8Array([3]));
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

  it("sends test requests with a number of its own and stops them (A-52)", async () => {
    const calls: { cmd: string; args: Record<string, unknown> }[] = [];
    let answer: (v: unknown) => void = () => {};
    mockIPC((cmd, args) => {
      calls.push({ cmd: cmd.replace("plugin:gembarq-studio|", ""), args: args as Record<string, unknown> });
      return cmd.endsWith("live_request") ? new Promise((r) => (answer = r)) : null;
    });
    const host = new TauriStudioHost();
    const spec = { reqId: 1, api: "Mes" } as unknown as Parameters<TauriStudioHost["liveRequest"]>[1];
    const ctl = new AbortController();
    void host.liveRequest("/w/a.gembarq", spec, false, new AbortController().signal);
    const second = host.liveRequest("/w/a.gembarq", spec, true, ctl.signal);
    ctl.abort();
    answer({ ok: false, error: { tag: "Cancelled" } });
    await second;
    expect(calls).toEqual([
      { cmd: "live_request", args: { sourcePath: "/w/a.gembarq", spec: { reqId: 1, api: "Mes" }, allowChanges: false } },
      { cmd: "live_request", args: { sourcePath: "/w/a.gembarq", spec: { reqId: 2, api: "Mes" }, allowChanges: true } },
      { cmd: "live_cancel", args: { reqId: 2 } },
    ]);
  });
});
