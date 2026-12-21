#!/usr/bin/env node
/**
 * Builds `crates/gembarq-wasm` for the Studio and the Node tests:
 *   target/wasm-pkg  — `wasm-bindgen --target nodejs` (Vitest integration tests)
 *   target/wasm-web  — `wasm-bindgen --target web` (Studio engine worker, aliased as `gembarq-wasm-web`)
 * Needs `wasm-bindgen-cli` matching the `wasm-bindgen` version in Cargo.lock. Each build records
 * a hash of its Rust sources (`scripts/wasm-stamp.mjs`), so tests can tell an old build.
 * Usage: node scripts/build-wasm.mjs [--debug] [--if-stale]
 *   --if-stale  build only when the sources changed since the last build (`pnpm dev`, `pnpm e2e`)
 */

import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sourceHash, WASM_OUT_DIRS, wasmStatus, writeStamp } from "./wasm-stamp.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const debug = process.argv.includes("--debug");
const profile = debug ? "debug" : "release";

function run(cmd, args) {
  console.log(`$ ${cmd} ${args.join(" ")}`);
  execFileSync(cmd, args, { cwd: repoRoot, stdio: "inherit" });
}

if (process.argv.includes("--if-stale") && WASM_OUT_DIRS.every((d) => wasmStatus(repoRoot, d).state === "fresh")) {
  console.log("The WASM build is up to date.");
  process.exit(0);
}

// Hash first: a source edited during the build leaves the build stale, not stamped fresh.
const hash = sourceHash(repoRoot);
run("cargo", ["build", "-p", "gembarq-wasm", "--target", "wasm32-unknown-unknown", ...(debug ? [] : ["--release"])]);
const wasm = path.join("target", "wasm32-unknown-unknown", profile, "gembarq_wasm.wasm");
run("wasm-bindgen", ["--target", "nodejs", "--out-dir", path.join("target", "wasm-pkg"), wasm]);
run("wasm-bindgen", ["--target", "web", "--out-dir", path.join("target", "wasm-web"), wasm]);
writeStamp(repoRoot, hash);
console.log("Recorded the WASM build's source hash.");
