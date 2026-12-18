import { fileURLToPath } from "node:url";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

// Tauri loads `dist/` (tauri.conf.json `frontendDist`); `pnpm tauri dev` and browser dev mode
// (D-01) use the dev server. The engine worker imports the `wasm-bindgen --target web` build of
// `gigiui-wasm` from `target/wasm-web` (`node scripts/build-wasm.mjs`).
export default defineConfig({
  plugins: [svelte()],
  clearScreen: false,
  resolve: {
    alias: {
      "gigiui-wasm-web": `${repoRoot}target/wasm-web/gigiui_wasm.js`,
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
  },
});
