import { FakeHost } from "@gembarq/host-bridge";
import type { IrTy } from "@gembarq/ir-types";
import { describe, expect, it } from "vitest";
import {
  csvReaderBehavior,
  folderBehavior,
  isFileValue,
  runBehaviorConformance,
  type RuntimeValue,
} from "./index.js";
import { LOOK_EVERY_MS, datedFolder } from "./behaviors/folder.js";

const HOUR = 3_600_000;

/** Runs a `Folder` over two files and gives the harness while it is alive. */
async function withFolder(props: Record<string, RuntimeValue>, use: (h: Parameters<NonNullable<Parameters<typeof runBehaviorConformance>[1]["activate"]>>[0]) => Promise<void>, setup?: (h: FakeHost) => void) {
  await runBehaviorConformance(folderBehavior, {
    props: { folder: "logs", ...props },
    activate: async (h) => {
      h.host.folders.seed("logs", { "b.csv": "x", "a.csv": "y" }, 10 * HOUR);
      setup?.(h.host);
      await h.instance.callAction!("refresh", []);
      await use(h);
    },
    stimulateAfterAbort: (h) => h.clock.advanceBy(HOUR),
  });
}

describe("Folder (A-60)", () => {
  it("lists files, looks again by itself and stops with the screen", async () => {
    await withFolder({ every: 5000, pattern: "*.csv" }, async (h) => {
      expect(h.instance.readExpr!("count")).toBe(2);
      expect(h.instance.readExpr!("busy")).toBe(false);
      h.host.folders.save("logs", "new.csv", "z", 11 * HOUR);
      h.clock.advanceBy(5000);
      expect(h.instance.readExpr!("busy")).toBe(false);
      await new Promise((r) => setTimeout(r));
      const files = h.instance.readExpr!("files") as RuntimeValue[];
      expect(files.map((f) => (isFileValue(f) ? f.handle.name : ""))).toEqual(["new.csv", "b.csv", "a.csv"]);
    });
  });

  it("tells about a missing folder once, and lets the operator point at another", async () => {
    await withFolder(
      {},
      async (h) => {
        expect(h.instance.readExpr!("problem")).toContain("instancer.toml");
        expect(await h.instance.callAction!("refresh", [])).toMatchObject({ ctor: "Err" });
        expect(h.emittedBeforeAbort.filter((e) => e.event === "error")).toHaveLength(1);
        expect(await h.instance.callAction!("choose", [])).toBe(true);
        expect(h.instance.folder!.view()).toMatchObject({ chosen: true, problem: "", count: 2 });
        await h.instance.callAction!("use_default", []);
        expect(h.instance.readExpr!("chosen")).toBe(false);
      },
      (host) => host.folders.missing.add("logs"),
    );
  });

  it("keeps the folder when the operator changes their mind or the PC forbids it", async () => {
    await withFolder({}, async (h) => {
      h.host.folders.nextChoice = null;
      expect(await h.instance.callAction!("choose", [])).toBe(false);
      h.host.folders.canChoose = false;
      expect(await h.instance.callAction!("choose", [])).toBe(false);
      expect(h.toasts).toMatchObject([{ severity: "error" }]);
      expect(h.instance.readExpr!("chosen")).toBe(false);
    });
  });

  it("reads and saves without ever replacing a file", async () => {
    await withFolder({}, async (h) => {
      const file = (h.instance.readExpr!("files") as RuntimeValue[])[0]!;
      expect(await h.instance.callAction!("read_text", [file])).toMatchObject({ ctor: "Ok", args: ["x"] });
      expect(await h.instance.callAction!("save", [file, "b.csv"])).toMatchObject({ ctor: "Ok", args: ["b (2).csv"] });
      expect(await h.instance.callAction!("save_text", ["hello", "note.txt"])).toMatchObject({ ctor: "Ok", args: ["note.txt"] });
      await h.instance.callAction!("refresh", []);
      expect(h.instance.readExpr!("count")).toBe(4);
      expect(await h.instance.callAction!("read_text", [null])).toMatchObject({ ctor: "Err" });
    });
  });
});

describe("a Folder that can be away (A-76)", () => {
  const settle = () => new Promise((r) => setTimeout(r));
  const looks = (h: FakeHost) => h.logEntries.filter((e) => e.op === "folder_check").length;

  it("tells when the folder goes away and comes back, and sends what was kept", async () => {
    await withFolder({ when_away: "keep", prefix: "L1_", new_folder: "day", subfolders: true }, async (h) => {
      const events = () => h.emittedBeforeAbort.map((e) => e.event).filter((e) => e !== "error");
      const later = async () => { h.clock.advanceBy(LOOK_EVERY_MS); await settle(); };
      expect([h.instance.readExpr!("reachable"), h.instance.readExpr!("waiting")]).toEqual([true, 0]);
      const day = datedFolder("day", h.clock.now());
      expect(await h.instance.callAction!("save_text", ["a", "r.txt"])).toMatchObject({ ctor: "Ok", args: [`${day}/L1_r.txt`] });

      h.host.folders.setAway("logs", true, 0);
      expect(await h.instance.callAction!("save_text", ["b", "r.txt", "OK"])).toMatchObject({ ctor: "Ok", args: [`${day}/OK/L1_r.txt`] });
      await h.instance.callAction!("add_line", ["one", "all.log"]);
      await h.instance.callAction!("add_line", ["two", "all.log"]);
      await settle();
      expect([h.instance.readExpr!("reachable"), h.instance.readExpr!("waiting")]).toEqual([false, 2]);
      await later();
      expect(events()).toEqual(["away"]);

      h.host.folders.setAway("logs", false, 0);
      await later();
      expect(events()).toEqual(["away", "back"]);
      expect([h.instance.readExpr!("reachable"), h.instance.readExpr!("waiting")]).toEqual([true, 0]);
      const files = (h.instance.readExpr!("files") as RuntimeValue[]).map((f) => (isFileValue(f) ? `${f.handle.folder ?? ""}/${f.handle.name}` : ""));
      expect(files).toEqual(expect.arrayContaining([`${day}/L1_r.txt`, `${day}/OK/L1_r.txt`, `${day}/L1_all.log`]));
      const log = h.host.folders.named("L1_all.log")!;
      expect(h.host.folders.file(log.id)!.text).toBe("one\ntwo\n");
    });
  });

  it("tells the app at once when it does not keep files", async () => {
    await withFolder({}, async (h) => {
      h.host.folders.setAway("logs", true, 0);
      expect(await h.instance.callAction!("save_text", ["a", "r.txt"])).toMatchObject({ ctor: "Err", args: [{ ctor: "Io", args: [expect.stringContaining("network")] }] });
      expect(await h.instance.callAction!("make_folder", ["new"])).toMatchObject({ ctor: "Err" });
      expect(await h.instance.callAction!("check", [])).toBe(false);
      h.host.folders.setAway("logs", false, 0);
      expect(await h.instance.callAction!("check", [])).toBe(true);
      expect(await h.instance.callAction!("make_folder", ["2026/OK"])).toMatchObject({ ctor: "Ok", args: ["2026/OK"] });
    });
  });

  it("asks the network only for apps that want to know", async () => {
    await withFolder({}, async (h) => {
      h.clock.advanceBy(HOUR);
      expect(looks(h.host)).toBe(0);
      h.instance.readExpr!("reachable");
      h.instance.readExpr!("reachable");
      expect(looks(h.host)).toBe(1);
      await settle();
      h.clock.advanceBy(LOOK_EVERY_MS);
      expect(looks(h.host)).toBe(2);
    });
  });

  it("names folders by the date on this PC", () => {
    const at = new Date(2026, 0, 5, 0, 30).getTime();
    expect(["day", "month", "year", "none"].map((e) => datedFolder(e, at))).toEqual(["2026-01-05", "2026-01", "2026", ""]);
  });
});

describe("CsvReader (A-60)", () => {
  const rows = { ty: { k: "list", of: { k: "record", fields: [{ name: "n", wire: "N", ty: { k: "int" } }] } } as unknown as IrTy, value: [] as RuntimeValue };

  it("fills the rows, keeps the old ones on a bad file, and empties them", async () => {
    await runBehaviorConformance(csvReaderBehavior, {
      binds: { rows },
      activate: async (h) => {
        const file = (id: string): RuntimeValue => ({ $kind: "file", handle: { id, name: `${id}.csv`, size: 1 } });
        h.host.setFileText("good", "N\n1\n2\n");
        h.host.setFileText("bad", "N\nx\n");
        expect(await h.instance.callAction!("read", [file("good")])).toMatchObject({ ctor: "Ok", args: [2] });
        expect(rows.value).toEqual([{ n: 1 }, { n: 2 }]);
        expect(await h.instance.callAction!("read", [file("bad")])).toMatchObject({ ctor: "Err", args: [{ ctor: "Io", args: ['bad.csv: line 2, column "N": "x" is not a whole number'] }] });
        expect(rows.value).toHaveLength(2);
        await h.instance.callAction!("clear", []);
        expect(rows.value).toEqual([]);
        expect(h.instance.readExpr!("count")).toBe(0);
      },
      stimulateAfterAbort: async (h) => {
        expect(await h.instance.callAction!("read", [null])).toBeNull();
      },
    });
  });
});
