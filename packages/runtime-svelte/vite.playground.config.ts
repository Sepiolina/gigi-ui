import path from "node:path";
import { fileURLToPath } from "node:url";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");

export default defineConfig({
  root: path.join(__dirname, "playground"),
  plugins: [svelte()],
  server: {
    fs: {
      allow: [repoRoot],
    },
  },
});
