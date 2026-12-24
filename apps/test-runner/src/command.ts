import fs from "node:fs";
import path from "node:path";
import { testApp, testsFileName, type AppReport, type LocalEngineClient, type TestResult } from "@gembarq/studio-ide/apptest";
import type { AppTest } from "@gembarq/ir-types/edit";
import { junit } from "./junit.js";

export const USAGE = `gembarq-test: runs the tests of Gembarq apps

Usage: gembarq-test [options] <app.gembarq | folder>…

Each app needs its tests next to it, in <app>.tests.json. Record them in Studio
(Preview, Tests) or write them by hand. A folder means every app in it that has tests.
No server, scanner or client PC is needed: the answers come from <app>.mocks.json.

Options:
  --filter <text>   only the tests with this text in their name
  --junit <file>    also write a report that build servers can read
  --help            this text

Exit code: 0 all passed, 1 a test failed, 2 nothing could be run.`;

/** What the command needs from outside. */
export interface CommandIo {
  readonly engine: () => LocalEngineClient;
  readonly print: (line: string) => void;
  readonly color: boolean;
}

/** What the tests of one app file did. */
export interface FileReport extends AppReport {
  readonly file: string;
}

const SKIP = new Set(["node_modules", "target", "dist"]);

/** The apps with tests in `dir` and the folders in it, sorted. */
function appsIn(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory() && !e.name.startsWith(".") && !SKIP.has(e.name)) out.push(...appsIn(p));
    else if (e.isFile() && e.name.endsWith(".gembarq") && fs.existsSync(path.join(dir, testsFileName(e.name)))) out.push(p);
  }
  return out.sort();
}

function readIf(file: string): string | null {
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
}

/** Runs the command and returns its exit code. */
export async function runCommand(args: readonly string[], io: CommandIo): Promise<number> {
  const paint = (code: number, text: string): string => (io.color ? `\x1b[${code}m${text}\x1b[0m` : text);
  const wrong = (text: string): number => {
    io.print(`gembarq-test: ${text}`);
    return 2;
  };

  let filter = "";
  let junitFile: string | null = null;
  const places: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--help" || a === "-h") {
      io.print(USAGE);
      return 0;
    }
    if (a === "--filter" || a === "--junit") {
      const v = args[++i];
      if (v === undefined) return wrong(`${a} needs a value after it`);
      if (a === "--filter") filter = v;
      else junitFile = v;
    } else if (a.startsWith("-")) return wrong(`there is no option ${a} (see --help)`);
    else places.push(a);
  }
  if (places.length === 0) {
    io.print(USAGE);
    return 2;
  }

  const apps = new Set<string>();
  for (const p of places) {
    if (!fs.existsSync(p)) return wrong(`there is no ${p}`);
    if (fs.statSync(p).isDirectory()) {
      const found = appsIn(p);
      if (found.length === 0) return wrong(`no app in ${p} has tests (<app>.tests.json next to it)`);
      for (const f of found) apps.add(f);
    } else if (!p.endsWith(".gembarq")) return wrong(`${p} is not a .gembarq file`);
    else if (!fs.existsSync(path.join(path.dirname(p), testsFileName(path.basename(p))))) return wrong(`${p} has no tests: ${testsFileName(path.basename(p))} is not next to it`);
    else apps.add(path.normalize(p));
  }

  const engine = io.engine();
  const reports: FileReport[] = [];
  for (const file of apps) {
    const dir = path.dirname(file);
    const name = path.basename(file);
    const r = await testApp(
      engine,
      {
        name,
        source: fs.readFileSync(file, "utf8"),
        mocks: readIf(path.join(dir, name.replace(/\.gembarq$/, ".mocks.json"))),
        tests: fs.readFileSync(path.join(dir, testsFileName(name)), "utf8"),
      },
      (t) => t.name.toLowerCase().includes(filter.trim().toLowerCase()),
    );
    if (r.errors.length === 0 && r.tests.length === 0) continue;
    reports.push({ file, ...r });
    io.print(paint(1, file));
    for (const e of r.errors) io.print(`  ${paint(31, "✗")} ${e}`);
    for (const [i, t] of r.results.entries()) {
      io.print(`  ${t.ok ? paint(32, "✓") : paint(31, "✗")} ${t.name}`);
      if (!t.ok) for (const line of failure(r.tests[i]!, t)) io.print(`      ${line}`);
    }
  }
  if (reports.length === 0) return wrong(filter ? `no test has “${filter}” in its name` : "the files have no tests in them");
  if (junitFile !== null) {
    fs.mkdirSync(path.dirname(path.resolve(junitFile)), { recursive: true });
    fs.writeFileSync(junitFile, junit(reports));
  }

  const results = reports.flatMap((r) => r.results);
  const bad = results.filter((t) => !t.ok).length;
  const broken = reports.filter((r) => r.errors.length > 0).length;
  const parts = [`${results.length - bad} passed`, ...(bad ? [`${bad} failed`] : []), ...(broken ? [`${broken} app${broken === 1 ? "" : "s"} could not run`] : [])];
  io.print("");
  io.print(paint(bad || broken ? 31 : 32, `${results.length} test${results.length === 1 ? "" : "s"}: ${parts.join(", ")}`));
  return bad ? 1 : broken ? 2 : 0;
}

/** Why a test failed, in a few lines. */
export function failure(test: AppTest, r: TestResult): string[] {
  const i = r.steps.findIndex((s) => s.state === "failed");
  const step = test.steps[i];
  return [
    ...(step ? [`Step ${i + 1}: ${step.words}`, r.steps[i]!.message ?? ""] : []),
    ...(r.problem !== undefined ? [r.problem] : []),
    ...(r.screen != null ? [`Screen ${r.screen} showed: ${(r.shown ?? []).slice(0, 12).join(" · ")}`] : []),
  ];
}
