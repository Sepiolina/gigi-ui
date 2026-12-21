/**
 * Vitest global setup for packages whose tests load the WASM engine (`ir-types`, `studio-ide`).
 * A WASM build older than the Rust sources fails the run with a clear message instead of
 * confusing test failures; a missing build skips those tests with a note (or fails when
 * `REQUIRE_WASM=1`, as in CI).
 */
import { wasmStatus } from "./wasm-stamp.mjs";

export default function setup() {
  const s = wasmStatus();
  if (s.state === "fresh") return;
  if (s.state === "missing" && process.env["REQUIRE_WASM"] !== "1") {
    console.warn(`\n⚠ ${s.message} The tests that need it are skipped.\n`);
    return;
  }
  throw new Error(s.message);
}
