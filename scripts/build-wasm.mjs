#!/usr/bin/env node
/**
 * Builds `crates/gembarq-wasm` for the Studio and the Node tests:
 *   target/wasm-pkg  — `wasm-bindgen --target nodejs` (Vitest integration tests)
 *   target/wasm-web  — `wasm-bindgen --target web` (Studio engine worker, aliased as `gembarq-wasm-web`)
 * Needs `wasm-bindgen-cli` matching the `wasm-bindgen` version in Cargo.lock.
 * Usage: node scripts/build-wasm.mjs [--debug]
 */

import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const debug = process.argv.includes("--debug");
const profile = debug ? "debug" : "release";

function run(cmd, args) {
  console.log(`$ ${cmd} ${args.join(" ")}`);
  execFileSync(cmd, args, { cwd: repoRoot, stdio: "inherit" });
}

run("cargo", ["build", "-p", "gembarq-wasm", "--target", "wasm32-unknown-unknown", ...(debug ? [] : ["--release"])]);
const wasm = path.join("target", "wasm32-unknown-unknown", profile, "gembarq_wasm.wasm");
run("wasm-bindgen", ["--target", "nodejs", "--out-dir", path.join("target", "wasm-pkg"), wasm]);
run("wasm-bindgen", ["--target", "web", "--out-dir", path.join("target", "wasm-web"), wasm]);
