#!/usr/bin/env node
/**
 * `pnpm dev`: Studio in browser dev mode on http://localhost:1430, with the WASM engine kept up
 * to date. It builds the WASM first when the Rust sources changed since the last build, then
 * starts the Vite dev server, and rebuilds the WASM whenever a file of the crates it is built
 * from changes (reload Studio afterwards if it does not reload by itself).
 *
 * Usage: pnpm dev [-- --no-watch]
 */

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { wasmCrates, wasmStatus, WASM_OUT_DIRS } from "./wasm-stamp.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const watchRust = !process.argv.includes("--no-watch");

function buildWasm() {
  const r = spawnSync(process.execPath, [path.join(repoRoot, "scripts", "build-wasm.mjs"), "--if-stale"], {
    cwd: repoRoot,
    stdio: "inherit",
  });
  return r.status === 0;
}

if (!buildWasm()) {
  console.error("\nThe WASM build failed; fix the Rust error above and run `pnpm dev` again.");
  process.exit(1);
}

const vite = spawn("pnpm", ["--filter", "@gembarq/studio-app", "dev"], {
  cwd: repoRoot,
  stdio: "inherit",
  shell: process.platform === "win32",
});
vite.on("exit", (code) => process.exit(code ?? 0));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => vite.kill(sig));

if (watchRust) {
  let timer = null;
  let building = false;
  let again = false;
  const rebuild = () => {
    timer = null;
    if (building) {
      again = true;
      return;
    }
    if (WASM_OUT_DIRS.every((d) => wasmStatus(repoRoot, d).state === "fresh")) return;
    building = true;
    console.log("\n[dev] Rust sources changed: rebuilding the WASM engine…");
    const ok = buildWasm();
    building = false;
    console.log(ok ? "[dev] WASM rebuilt. Reload Studio if it did not reload." : "[dev] The WASM build failed; Studio keeps the last good engine.");
    if (again) {
      again = false;
      rebuild();
    }
  };
  for (const c of wasmCrates(repoRoot)) {
    fs.watch(path.join(repoRoot, "crates", c), { recursive: true }, (_e, file) => {
      if (!file || String(file).split(/[\\/]/).includes("target")) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(rebuild, 400);
    });
  }
  console.log(`[dev] Watching ${wasmCrates(repoRoot).join(", ")} for the WASM engine.`);
}
