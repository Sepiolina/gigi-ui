import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { pdfAssets } from "@gembarq/runtime-svelte/pdf-assets";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
const file = JSON.parse(readFileSync(new URL("package.json", import.meta.url), "utf8")) as { version: string };
// A release build is named after its tag, so a preview says which one it is (A-77).
const version = /^v(\d+\.\d+\.\d+.*)$/.exec(process.env["GEMBARQ_RELEASE"] ?? "")?.[1] ?? file.version;

// Tauri loads `dist/` (tauri.conf.json `frontendDist`); `pnpm tauri dev` and browser dev mode
// (D-01) use the dev server. The engine worker imports the `wasm-bindgen --target web` build of
// `gembarq-wasm` from `target/wasm-web` (`node scripts/build-wasm.mjs`).
export default defineConfig({
  plugins: [svelte(), pdfAssets()],
  // Shown in Help → About (A-34).
  define: { __STUDIO_VERSION__: JSON.stringify(version) },
  clearScreen: false,
  resolve: {
    alias: {
      "gembarq-wasm-web": `${repoRoot}target/wasm-web/gembarq_wasm.js`,
    },
  },
  server: { port: 1430, strictPort: true, fs: { allow: [repoRoot] } },
  preview: { port: 1430, strictPort: true },
  worker: { format: "es" },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: ["es2022", "chrome105", "safari15"],
    chunkSizeWarningLimit: 2048,
    // Studio, and the Live Preview page it loads in an iframe (RFC-001 §8.5).
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL("index.html", import.meta.url)),
        preview: fileURLToPath(new URL("preview.html", import.meta.url)),
      },
    },
  },
});
