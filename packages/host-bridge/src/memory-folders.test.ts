import { describe, expect, it } from "vitest";
import { MemoryFolders, matchesPattern } from "./memory-folders.js";

const spec = { scopeId: "s", epoch: 1, folder: "logs", subfolders: false, limit: 10 };

describe("MemoryFolders (A-60)", () => {
  it("lists the newest first, and folders inside only when asked", () => {
    const m = new MemoryFolders();
    m.seed("logs", { "a.csv": "1", "b.txt": "22", "in/c.csv": "3" }, 1_000_000_000);
    expect(m.list(spec).files.map((f) => f.name)).toEqual(["a.csv", "b.txt"]);
    const deep = m.list({ ...spec, subfolders: true, pattern: "*.CSV", limit: 1 });
    expect(deep).toMatchObject({ total: 2, files: [{ name: "a.csv", size: 1 }] });
  });

  it("keeps a file's handle when the files are given again", () => {
    const m = new MemoryFolders();
    m.seed("logs", { "a.csv": "1" }, 1);
    const id = m.list(spec).files[0]!.id;
    m.seed("logs", { "z.csv": "0", "a.csv": "12" }, 1);
    expect(m.list(spec).files.find((f) => f.name === "a.csv")!.id).toBe(id);
  });

  it("never replaces a file", () => {
    const m = new MemoryFolders();
    expect([m.save("logs", "a.csv", "1", 1), m.save("logs", "A.csv", "2", 2), m.save("logs", "a.csv", "3", 3)]).toEqual(["a.csv", "A (2).csv", "a (3).csv"]);
  });

  it("matches patterns as the client PC does", () => {
    expect(matchesPattern("SN (1).CSV", "*.csv")).toBe(true);
    expect(matchesPattern("a.log", "*.csv; *.log")).toBe(true);
    expect(matchesPattern("acsv", "*.csv")).toBe(false);
    expect(matchesPattern("a1.txt", "a?.txt")).toBe(true);
    expect(matchesPattern("anything", undefined)).toBe(true);
  });

  it("keeps files while a folder is away, and refuses them without `keep` (A-76)", () => {
    const f = new MemoryFolders();
    const save = (name: string, keep: boolean, into?: string) => f.put({ folder: "nas", fileId: "x", name, keep, ...(into ? { into } : {}) }, "text", 1);
    expect(save("a.txt", true, "2026-12-26\\OK:1/..")).toEqual({ name: "2026-12-26/OK_1/a.txt", waiting: 0 });
    f.setAway("nas", true, 1);
    expect(f.check("nas")).toMatchObject({ reachable: false, waiting: 0, problem: expect.stringContaining("network") });
    expect(() => save("b.txt", false)).toThrow("network");
    expect(save("b.txt", true)).toEqual({ name: "b.txt", waiting: 1 });
    for (const line of ["one", "two\nhalves"]) f.put({ folder: "nas", name: "day.log", keep: true }, line, 1);
    expect(f.check("nas").waiting).toBe(2);
    expect(f.setAway("nas", false, 2)).toEqual(["b.txt", "day.log"]);
    expect(f.check("nas")).toEqual({ reachable: true, waiting: 0 });
    expect(f.file(f.named("day.log")!.id)!.text).toBe("one\ntwo halves\n");
    expect(() => f.make("nas", " / ")).toThrow("no name");
  });
});
