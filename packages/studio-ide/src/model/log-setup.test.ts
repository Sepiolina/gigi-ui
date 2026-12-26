import { describe, expect, it } from "vitest";
import { USUAL_LOGS, exampleFile, folderTrouble, logFolder, logSetupLines, prefixTrouble, readLogSetup, sampleLines, spaceMb, type LogSetup } from "./log-setup.js";

const at = (part: Partial<LogSetup>): LogSetup => ({ ...USUAL_LOGS, ...part });

describe("log files on the client PC (A-75)", () => {
  it("writes only what differs from what a PC does by itself", () => {
    expect(logSetupLines(USUAL_LOGS)).toBeNull();
    expect(logSetupLines(at({ place: "pc", pcFolder: " D:\\logs " }))).toBe("[log]\nfolder = 'D:\\logs'");
    expect(logSetupLines(at({ amount: "problems", space: "small", json: true }))).toBe('[log]\nlevel = "warn"\nmax_file_mb = 2\nkeep_files = 9\nformat = "json"');
    // A quote in the path needs the other kind of TOML text.
    expect(logSetupLines(at({ place: "pc", pcFolder: "D:\\Ann's logs" }))).toBe('[log]\nfolder = "D:\\\\Ann\'s logs"');
  });

  it("gives every PC its own folder on a share, once", () => {
    const own = "[log.send]\nto = '\\\\nas\\logs\\{instancer_id}'";
    expect(logSetupLines(at({ place: "shared", sharedFolder: "\\\\nas\\logs\\" }))).toBe(own);
    // Its id in the name of every file will do as well.
    expect(logFolder(at({ place: "shared", sharedFolder: "\\\\nas\\logs", prefix: "{instancer_id}_" }))).toBe("\\\\nas\\logs");
    expect(logSetupLines(at({ place: "shared", sharedFolder: "\\\\nas\\logs\\{instancer_id}" }))).toBe(own);
    expect(exampleFile(at({ place: "shared", sharedFolder: "\\\\nas\\logs" }))).toBe("\\\\nas\\logs\\LINE01-ST07\\instancer_2026-12-25.log");
    expect(exampleFile(at({ place: "shared", sharedFolder: "/mnt/logs/" }))).toBe("/mnt/logs/LINE01-ST07/instancer_2026-12-25.log");
  });

  it("names the files and folders on the share (A-76)", () => {
    const s = at({ place: "shared", sharedFolder: "\\\\nas\\logs", prefix: " {instancer_id}_ ", newFolder: "month", amount: "problems" });
    expect(logSetupLines(s)).toBe("[log]\nlevel = \"warn\"\n\n[log.send]\nto = '\\\\nas\\logs'\nprefix = '{instancer_id}_'\nnew_folder = \"month\"");
    expect(exampleFile(s)).toBe("\\\\nas\\logs\\2026-12\\LINE01-ST07_instancer_2026-12-25.log");
    expect(prefixTrouble(s)).toBeNull();
    expect(prefixTrouble({ ...s, prefix: "a/b" })).toContain("/");
    expect(prefixTrouble({ ...s, prefix: "{pc}" })).toContain("{");
    // It is not used for a folder on the PC, so it cannot be wrong there.
    expect(prefixTrouble({ ...s, place: "pc", prefix: "a/b" })).toBeNull();
  });

  it("says what is wrong with a folder before it reaches a PC", () => {
    const pc = (pcFolder: string) => folderTrouble(at({ place: "pc", pcFolder }));
    const shared = (sharedFolder: string) => folderTrouble(at({ place: "shared", sharedFolder }));
    expect(pc("D:\\Gembarq\\logs")).toBeNull();
    expect(pc("/var/log/gembarq")).toBeNull();
    expect(pc("  ")?.stop).toBe(true);
    expect(pc("D:\\what?")).toMatchObject({ stop: true, text: expect.stringContaining("?") });
    expect(pc("D:\\{pc}")?.stop).toBe(true);
    expect(pc("logs")).toMatchObject({ stop: false, text: expect.stringContaining("next to instancer.toml") });
    expect(pc("\\\\nas\\logs")).toMatchObject({ stop: false, text: expect.stringContaining("every PC writes its own file") });
    expect(shared("\\\\nas\\logs")).toBeNull();
    expect(shared("n:\\logs")).toMatchObject({ stop: false, text: expect.stringContaining("N:") });
    expect(shared("nas")?.stop).toBe(true);
    expect(folderTrouble(at({ place: "usual", pcFolder: "" }))).toBeNull();
  });

  it("shows lines as the file has them, and which are left out", () => {
    const written = (s: LogSetup) => sampleLines(s).filter((l) => l.written).map((l) => l.key);
    expect(written(at({ amount: "problems" }))).toEqual(["problems"]);
    expect(written(USUAL_LOGS)).toEqual(["normal", "problems"]);
    expect(written(at({ amount: "everything" }))).toHaveLength(3);
    expect(sampleLines(USUAL_LOGS)[1]!.text).toBe("2026-12-25T14:55:02.120Z INFO  [api] Mes.order answered 200 in 42 ms ms=42 status=200");
    expect(JSON.parse(sampleLines(at({ json: true }))[2]!.text)).toMatchObject({ level: "warn", category: "api", status: 503 });
  });

  it("counts the space with the file being written", () => {
    expect([spaceMb("small"), spaceMb("normal"), spaceMb("large")]).toEqual([20, 110, 1000]);
  });

  it("keeps what was chosen and survives junk", () => {
    const mine = at({ place: "shared", sharedFolder: "\\\\nas\\x", amount: "everything", json: true, prefix: "L1_", newFolder: "day" });
    expect(readLogSetup(JSON.parse(JSON.stringify(mine)))).toEqual(mine);
    expect(readLogSetup({ place: "moon", amount: 3, pcFolder: null, space: "toString", newFolder: "week" })).toEqual(USUAL_LOGS);
    expect(readLogSetup(null)).toEqual(USUAL_LOGS);
  });
});
