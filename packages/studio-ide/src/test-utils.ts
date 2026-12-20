// Test helpers (Node only; not exported from the package).
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { WasmEngineModule } from "./engine/client.js";

const here = path.dirname(fileURLToPath(import.meta.url));
/** Repository root. */
export const repoRoot = path.resolve(here, "..", "..", "..");
const wasmEntry = path.join(repoRoot, "target", "wasm-pkg", "gembarq_wasm.js");

/** `true` if the Node build of `gembarq-wasm` exists (or CI requires it). */
export const wasmAvailable = process.env["REQUIRE_WASM"] === "1" || fs.existsSync(wasmEntry);

/** Loads `target/wasm-pkg` (built by `node scripts/build-wasm.mjs`). */
export function loadWasm(): WasmEngineModule {
  if (!fs.existsSync(wasmEntry)) throw new Error(`WASM package not built at ${wasmEntry}`);
  return createRequire(import.meta.url)(wasmEntry) as WasmEngineModule;
}

/** Reads a file relative to the repository root. */
export function readRepoFile(rel: string): string {
  return fs.readFileSync(path.join(repoRoot, rel), "utf8");
}

/**
 * A fresh in-memory `localStorage`. Node 25+ defines its own `localStorage` global (undefined
 * without --localstorage-file), which can shadow the DOM environment's.
 */
export function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}
