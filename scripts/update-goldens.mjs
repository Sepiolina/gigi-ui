#!/usr/bin/env node
/**
 * `pnpm goldens`: rewrites the golden files after an intended change, in the order they depend
 * on each other, then lists what changed so the diff can be reviewed before committing.
 *
 *   1. Generated IR schema, descriptors and TypeScript types (`scripts/codegen-ir.mjs`).
 *   2. Snapshot files of every crate that uses `insta` (parse, format, sema, IR, edit:
 *      `tests/fixtures/**`), written in place.
 *   3. `tests/fixtures/ir/digests.json`, the reference apps' IR digests.
 *
 * With flags:
 *   --pkg  the package format test vectors (`crates/gembarq-pkg/tests/vectors`). Only for an
 *          intended change of the package format.
 *   --e2e  the Playwright golden file (`apps/studio-tauri/e2e/golden/scan_station.gembarq`).
 *          Builds the WASM first when it is older than the Rust sources.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);

function run(label, cmd, cmdArgs, env = {}) {
  console.log(`\n\x1b[1m▶ ${label}\x1b[0m\n$ ${cmd} ${cmdArgs.join(" ")}`);
  execFileSync(cmd, cmdArgs, {
    cwd: repoRoot,
    stdio: "inherit",
    env: { ...process.env, ...env },
    shell: process.platform === "win32",
  });
}

/** Crates with `insta` among their dev-dependencies. */
function instaCrates() {
  return fs
    .readdirSync(path.join(repoRoot, "crates"))
    .filter((c) => {
      const toml = path.join(repoRoot, "crates", c, "Cargo.toml");
      return fs.existsSync(toml) && /^insta\b/m.test(fs.readFileSync(toml, "utf8"));
    })
    .sort();
}

run("Generated schema and TypeScript types", "node", ["scripts/codegen-ir.mjs"]);

const crates = instaCrates();
run(
  `Snapshots (${crates.join(", ")})`,
  "cargo",
  ["test", ...crates.flatMap((c) => ["-p", c])],
  // Write every changed snapshot in place and let the run pass, so all of them update at once.
  { INSTA_UPDATE: "always", INSTA_FORCE_PASS: "1" },
);

run("Reference app digests", "node", ["scripts/check-example-digests.mjs", "--update"]);

if (args.includes("--pkg")) {
  run("Package format vectors", "cargo", ["test", "-p", "gembarq-pkg", "--test", "golden_vectors"], { GEMBARQ_BLESS: "1" });
}

if (args.includes("--e2e")) {
  run("WASM engine (if older than the Rust sources)", "node", ["scripts/build-wasm.mjs", "--if-stale"]);
  run("Playwright golden file", "pnpm", ["--filter", "@gembarq/studio-app", "exec", "playwright", "test", "e2e/canvas-sheet.spec.ts", "--trace", "off"], {
    UPDATE_GOLDEN: "1",
  });
}

const changed = execFileSync(
  "git",
  ["status", "--short", "--", "tests/fixtures", "packages/ir-types/schema", "packages/ir-types/src", "crates/gembarq-pkg/tests/vectors", "apps/studio-tauri/e2e/golden"],
  { cwd: repoRoot, encoding: "utf8" },
).trim();
console.log(changed ? `\nChanged golden files (review the diff before committing):\n${changed}` : "\nNo golden file changed.");
