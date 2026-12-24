import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { defineConfig } from "vite";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

// One file with everything in it, the compiler included, so a build server needs only Node.
export default defineConfig({
  plugins: [
    {
      name: "packed-compiler",
      resolveId: (id) => (id === "virtual:compiler" ? "\0compiler" : null),
      load: (id) =>
        id === "\0compiler"
          ? `export default ${JSON.stringify(gzipSync(readFileSync(`${repoRoot}target/wasm-web/gembarq_wasm_bg.wasm`), { level: 9 }).toString("base64"))};`
          : null,
    },
  ],
  resolve: { alias: { "gembarq-wasm-web": `${repoRoot}target/wasm-web/gembarq_wasm.js` } },
  ssr: { noExternal: true },
  build: {
    ssr: "src/main.ts",
    outDir: "dist",
    emptyOutDir: true,
    target: "node20",
    minify: true,
    rollupOptions: {
      output: { entryFileNames: "gembarq-test.mjs", banner: "#!/usr/bin/env node", codeSplitting: false },
    },
  },
});
