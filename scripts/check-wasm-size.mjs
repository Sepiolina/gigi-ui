#!/usr/bin/env node
/**
 * Verifies the compiled `gembarq_wasm` binary stays within RFC-001 §13.1's 2 MiB gzipped budget.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const wasmPath =
  process.argv[2] ??
  path.join(repoRoot, "target", "wasm-pkg", "gembarq_wasm_bg.wasm");

const MAX_GZ_BYTES = 2 * 1024 * 1024; // 2 MiB (RFC-001 §13.1)

const raw = fs.readFileSync(wasmPath);
const gz = zlib.gzipSync(raw, { level: 9 });
const rawKib = (raw.length / 1024).toFixed(1);
const gzKib = (gz.length / 1024).toFixed(1);
const budgetKib = (MAX_GZ_BYTES / 1024).toFixed(1);

console.log(`WASM size (${path.relative(repoRoot, wasmPath)}): ${rawKib} KiB raw, ${gzKib} KiB gzipped (budget <= ${budgetKib} KiB)`);

if (gz.length > MAX_GZ_BYTES) {
  console.error(`FAIL: gzipped WASM (${gz.length} bytes) exceeds 2 MiB budget (${MAX_GZ_BYTES} bytes)`);
  process.exit(1);
}
