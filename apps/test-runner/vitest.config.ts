import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    // A WASM build older than the Rust sources stops the run with "run pnpm wasm".
    globalSetup: ["../../scripts/vitest-wasm-guard.mjs"],
  },
});
