#!/usr/bin/env node
/**
 * Runs what CI runs, on this machine: the `run:` steps of `.github/workflows/ci.yml`, read from
 * the file itself so the two cannot drift apart.
 *
 * Usage:
 *   pnpm run ci                     # rust, web, examples, wasm, studio, codegen-drift
 *   pnpm run ci -- rust web         # only these jobs
 *   pnpm run ci -- --list           # the jobs and their steps
 *   pnpm run ci -- --all            # also the jobs left out by default (bundle)
 *
 * Left out on purpose:
 *   - steps that set up a CI machine: checkout, toolchain and package installs, caches, apt;
 *   - steps that use an action instead of a command (cargo-deny: run `cargo deny check` when it
 *     is installed);
 *   - the `bundle` job by default: it builds the Instancer installers, which takes a while and
 *     needs the Tauri system libraries.
 * Steps with `if: runner.os == 'Linux'` or `'Windows'` run only on that OS.
 *
 * A `git diff --exit-code <paths>` step (codegen drift) compares with the files as they were when
 * its job started, not with the last commit, so uncommitted work passes when it is up to date.
 */

import { execFileSync, execSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const workflow = yaml.load(fs.readFileSync(path.join(repoRoot, ".github", "workflows", "ci.yml"), "utf8"));

const SETUP = /^(checkout|install|setup|rust cache|upload)/i;
const OPTIONAL = new Set(["bundle"]);
const runnerOs = process.platform === "win32" ? "Windows" : process.platform === "darwin" ? "macOS" : "Linux";

/** Find Git Bash on Windows even when bash.exe is not on PATH. */
function findWindowsBash() {
  const candidates = [];
  try {
    const gitOut = execFileSync("where.exe", ["git"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const gitPath = gitOut.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
    if (gitPath) candidates.push(path.resolve(path.dirname(gitPath), "..", "bin", "bash.exe"));
  } catch {
    // Ignore when git is not found on PATH.
  }
  candidates.push("C:\\Program Files\\Git\\bin\\bash.exe");
  if (process.env.LOCALAPPDATA) {
    candidates.push(path.join(process.env.LOCALAPPDATA, "Programs", "Git", "bin", "bash.exe"));
  }
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (found) return found;
  try {
    const bashOut = execFileSync("where.exe", ["bash"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const bashPaths = bashOut.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && fs.existsSync(line));
    const nonSystem = bashPaths.find((line) => !/\\System32\\bash\.exe$/i.test(line));
    if (nonSystem) return nonSystem;
    if (bashPaths[0]) return bashPaths[0];
  } catch {
    // Fall through to plain "bash".
  }
  return "bash";
}

const bashShell = process.platform === "win32" ? findWindowsBash() : "/bin/bash";

/** A job's steps this script runs. */
export function localSteps(job) {
  return (job.steps ?? []).filter((s) => {
    if (!s.run || SETUP.test(s.name ?? "")) return false;
    const cond = s.if ?? "";
    const m = /runner\.os\s*==\s*'(\w+)'/.exec(cond);
    return !m || m[1] === runnerOs;
  });
}

const DRIFT = /^git diff --exit-code\s+(.+)$/;

/** A hash of every file under `paths` (node_modules left out), to tell whether a step changed any. */
function treeHash(paths) {
  const h = createHash("sha256");
  const walk = (p) => {
    if (!fs.existsSync(p)) return;
    if (fs.statSync(p).isDirectory()) {
      for (const name of fs.readdirSync(p).sort()) if (name !== "node_modules") walk(path.join(p, name));
    } else {
      h.update(path.relative(repoRoot, p)).update("\0").update(fs.readFileSync(p)).update("\0");
    }
  };
  for (const p of paths) walk(path.join(repoRoot, p));
  return h.digest("hex");
}

const args = process.argv.slice(2);
const jobs = Object.entries(workflow.jobs);
if (args.includes("--list")) {
  for (const [id, job] of jobs) {
    console.log(`${id}${OPTIONAL.has(id) ? " (with --all)" : ""}`);
    for (const s of localSteps(job)) console.log(`  - ${s.name}`);
  }
  process.exit(0);
}

const wanted = args.filter((a) => !a.startsWith("--"));
const unknown = wanted.filter((w) => !jobs.some(([id]) => id === w));
if (unknown.length > 0) {
  console.error(`Unknown job ${unknown.join(", ")}. Jobs: ${jobs.map(([id]) => id).join(", ")}`);
  process.exit(2);
}
const chosen = jobs.filter(([id]) => (wanted.length > 0 ? wanted.includes(id) : args.includes("--all") || !OPTIONAL.has(id)));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gembarq-ci-"));
const env = {
  ...process.env,
  CARGO_TERM_COLOR: "always",
  ...workflow.env,
  RUNNER_TEMP: tmp,
  RUNNER_OS: runnerOs,
  CI: "",
};

const started = Date.now();
const done = [];
for (const [id, job] of chosen) {
  if (localSteps(job).length === 0) {
    console.log(`\n· ${id}: no command steps (CI runs an action). ${id === "deny" ? "Run `cargo deny check` if cargo-deny is installed." : ""}`);
    continue;
  }
  const driftPaths = localSteps(job).flatMap((s) => DRIFT.exec(s.run.trim())?.[1].split(/\s+/) ?? []);
  const before = driftPaths.length > 0 ? treeHash(driftPaths) : "";
  for (const step of localSteps(job)) {
    const label = `${id} › ${step.name}`;
    console.log(`\n\x1b[1m▶ ${label}\x1b[0m`);
    const t0 = Date.now();
    const drift = DRIFT.exec(step.run.trim());
    if (drift) {
      const paths = drift[1].split(/\s+/);
      if (treeHash(driftPaths) !== before) {
        console.error(`The generated files under ${paths.join(" ")} were out of date. They are regenerated now: check \`git status\` and commit them.`);
        console.error(`\n\x1b[31m✗ ${label} failed.\x1b[0m`);
        fs.rmSync(tmp, { recursive: true, force: true });
        process.exit(1);
      }
      done.push(`✓ ${label} (compared with the files before this job)`);
      continue;
    }
    try {
      execSync(step.run, {
        cwd: repoRoot,
        stdio: "inherit",
        env: { ...env, ...job.env, ...step.env },
        ...(step.shell === "bash" || process.platform !== "win32" ? { shell: bashShell } : {}),
      });
      done.push(`✓ ${label} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
    } catch (err) {
      if (err && typeof err === "object" && "code" in err && err.code) {
        console.error(err.message);
      }
      console.error(`\n\x1b[31m✗ ${label} failed.\x1b[0m Fix it and run \`pnpm run ci -- ${id}\` again.`);
      fs.rmSync(tmp, { recursive: true, force: true });
      process.exit(1);
    }
  }
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${done.join("\n")}\n\nAll ${done.length} steps passed in ${((Date.now() - started) / 60000).toFixed(1)} min.`);
