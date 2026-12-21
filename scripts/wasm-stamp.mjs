#!/usr/bin/env node
/**
 * Is the WASM build up to date with the Rust sources it is built from?
 *
 * `build-wasm.mjs` writes a hash of those sources next to each build
 * (`target/wasm-pkg/source-hash.txt`, `target/wasm-web/source-hash.txt`). The sources are the
 * `gembarq-wasm` crate and every `gembarq-*` crate it depends on (read from their Cargo.toml),
 * plus the workspace `Cargo.toml`, `Cargo.lock` and `rust-toolchain.toml`.
 *
 * Usage:
 *   node scripts/wasm-stamp.mjs           # prints the state; exit 1 when stale or missing
 *   import { wasmStatus } from "./wasm-stamp.mjs"
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const WASM_OUT_DIRS = [path.join("target", "wasm-pkg"), path.join("target", "wasm-web")];
const STAMP = "source-hash.txt";

/** `gembarq-wasm` and the workspace crates it depends on, transitively. */
export function wasmCrates(root = repoRoot) {
  const seen = new Set();
  const visit = (name) => {
    if (seen.has(name)) return;
    const toml = path.join(root, "crates", name, "Cargo.toml");
    if (!fs.existsSync(toml)) return;
    seen.add(name);
    const text = fs.readFileSync(toml, "utf8");
    // Only [dependencies]: dev-dependencies do not go into the build.
    const deps = /\n\[dependencies\]\n([\s\S]*?)(\n\[|$)/.exec(text)?.[1] ?? "";
    for (const m of deps.matchAll(/^(gembarq-[a-z0-9-]+)\s*[.=]/gm)) visit(m[1]);
  };
  visit("gembarq-wasm");
  return [...seen].sort();
}

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== "target" && e.name !== "tests" && e.name !== "benches") walk(p, out);
    } else out.push(p);
  }
}

/** Every file the WASM build reads, sorted, relative to the repository root. */
export function wasmSources(root = repoRoot) {
  const files = [];
  for (const name of ["Cargo.toml", "Cargo.lock", "rust-toolchain.toml"]) {
    if (fs.existsSync(path.join(root, name))) files.push(path.join(root, name));
  }
  for (const c of wasmCrates(root)) walk(path.join(root, "crates", c), files);
  return files.map((f) => path.relative(root, f).split(path.sep).join("/")).sort();
}

/** Hash of the WASM build's sources (paths and contents). */
export function sourceHash(root = repoRoot) {
  const h = crypto.createHash("sha256");
  for (const rel of wasmSources(root)) {
    h.update(rel);
    h.update("\0");
    h.update(fs.readFileSync(path.join(root, rel)));
    h.update("\0");
  }
  return h.digest("hex");
}

/** Records that the builds in `WASM_OUT_DIRS` match the current sources. */
export function writeStamp(root = repoRoot, hash = sourceHash(root)) {
  for (const d of WASM_OUT_DIRS) {
    const dir = path.join(root, d);
    if (fs.existsSync(dir)) fs.writeFileSync(path.join(dir, STAMP), `${hash}\n`);
  }
}

/** The newest source file, to name in the message. */
function newestSource(root) {
  let best = null;
  for (const rel of wasmSources(root)) {
    const t = fs.statSync(path.join(root, rel)).mtimeMs;
    if (!best || t > best.t) best = { rel, t };
  }
  return best?.rel ?? "crates/";
}

/**
 * `{ state: "fresh" | "stale" | "missing", message }` for `target/wasm-pkg` (Node tests) or
 * `target/wasm-web` (Studio).
 */
export function wasmStatus(root = repoRoot, outDir = WASM_OUT_DIRS[0]) {
  const dir = path.join(root, outDir);
  if (!fs.existsSync(path.join(dir, "gembarq_wasm.js"))) {
    return { state: "missing", message: `The WASM build is missing (${outDir}). Run \`pnpm wasm\`.` };
  }
  const stampFile = path.join(dir, STAMP);
  const stamp = fs.existsSync(stampFile) ? fs.readFileSync(stampFile, "utf8").trim() : "";
  if (stamp === sourceHash(root)) return { state: "fresh", message: `${outDir} is up to date.` };
  const why = stamp ? `older than ${newestSource(root)}` : "from before build stamps";
  return { state: "stale", message: `The WASM build in ${outDir} is ${why}. Run \`pnpm wasm\`.` };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let bad = false;
  for (const d of WASM_OUT_DIRS) {
    const s = wasmStatus(repoRoot, d);
    console.log(s.message);
    if (s.state !== "fresh") bad = true;
  }
  process.exit(bad ? 1 : 0);
}
