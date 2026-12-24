import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LocalEngineClient, type WasmEngineModule } from "@gembarq/studio-ide/apptest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCommand } from "./command.js";

const wasm = fileURLToPath(new URL("../../../target/wasm-pkg/gembarq_wasm.js", import.meta.url));
const available = process.env["REQUIRE_WASM"] === "1" || fs.existsSync(wasm);

const APP = `app "Counter" version "1.0.0" start Main { lang = 1 }
station Main {
  local { n: Int = 0 }
  layout { Button#add(text: "Add one"); Text(text: "Count {local.n}") }
  events { on add.click { set local.n += 1 } }
}
`;

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "gembarq-test-"));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function put(name: string, text: string): string {
  const file = path.join(dir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

async function run(...args: string[]): Promise<{ code: number; out: string }> {
  const lines: string[] = [];
  const code = await runCommand(args, {
    engine: () => new LocalEngineClient(createRequire(import.meta.url)(wasm) as WasmEngineModule),
    print: (l) => lines.push(l),
    color: false,
  });
  return { code, out: lines.join("\n") };
}

const tests = (...all: [string, unknown[]][]): string => JSON.stringify({ tests: all.map(([name, steps]) => ({ name, steps })) });
const good: [string, unknown[]] = ["It counts", [{ press: "Add one" }, { see: "Count 1" }]];
const bad: [string, unknown[]] = ["It counts <twice>", [{ press: "Add one" }, { see: "Count 2" }]];

describe("gembarq-test", () => {
  it("says how to use it when it cannot start", async () => {
    expect(await run()).toMatchObject({ code: 2, out: expect.stringContaining("Usage:") as string });
    expect(await run("--help")).toMatchObject({ code: 0 });
    expect(await run("--fast", dir)).toEqual({ code: 2, out: "gembarq-test: there is no option --fast (see --help)" });
    expect(await run("--junit")).toEqual({ code: 2, out: "gembarq-test: --junit needs a value after it" });
    expect((await run(path.join(dir, "no.gembarq"))).out).toContain("there is no ");
    expect((await run(dir)).out).toContain("has tests (<app>.tests.json next to it)");
    expect((await run(put("a.gembarq", APP))).out).toContain("has no tests: a.tests.json is not next to it");
  });

  it.runIf(available)("runs every app in a folder that has tests", async () => {
    put("one.gembarq", APP);
    put("one.tests.json", tests(good));
    put("line 2/two.gembarq", APP);
    put("line 2/two.tests.json", tests(good));
    put("no-tests.gembarq", APP);
    put("node_modules/x/three.gembarq", APP);
    put("node_modules/x/three.tests.json", tests(bad));
    const r = await run(dir);
    expect(r.code).toBe(0);
    expect(r.out).toContain("2 tests: 2 passed");
  });

  it.runIf(available)("says which step failed and what was on the screen, also for a build server", async () => {
    const app = put("one.gembarq", APP);
    put("one.tests.json", tests(good, bad));
    const report = path.join(dir, "out", "report.xml");
    const r = await run("--junit", report, app);
    expect(r.code).toBe(1);
    expect(r.out).toContain("✓ It counts\n");
    expect(r.out).toContain("“Count 2” is not on the screen.");
    expect(r.out).toContain("Screen Main showed: Add one · Count 1");
    expect(r.out).toContain("2 tests: 1 passed, 1 failed");
    const xml = fs.readFileSync(report, "utf8");
    expect(xml).toContain('tests="2" failures="1" errors="0"');
    expect(xml).toContain('name="It counts &lt;twice&gt;"');
    expect((await run("--filter", "TWICE", app)).out).toContain("1 test: 0 passed, 1 failed");
    expect(await run("--filter", "nope", app)).toEqual({ code: 2, out: "gembarq-test: no test has “nope” in its name" });
  });

  it.runIf(available)("ends with 2 when an app or its tests file has a mistake", async () => {
    const app = put("one.gembarq", APP.replace("local.n +=", "local.m +="));
    put("one.tests.json", tests(good));
    expect(await run(app)).toMatchObject({ code: 2, out: expect.stringContaining("one.gembarq has errors, so it cannot run") as string });
    put("one.tests.json", "{");
    expect((await run(app)).code).toBe(2);
  });
});
