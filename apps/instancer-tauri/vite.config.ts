import { pdfAssets } from "@gembarq/runtime-svelte/pdf-assets";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";

// Tauri loads `dist/` (tauri.conf.json `frontendDist`); `pnpm tauri dev` uses the dev server.
export default defineConfig({
  plugins: [svelte(), pdfAssets()],
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: ["es2022", "chrome105", "safari15"],
    // Instancer runs offline from `tauri://` assets; one chunk keeps the CSP simple.
    chunkSizeWarningLimit: 2048,
  },
});
