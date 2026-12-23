import { createReadStream, readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const root = path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));

/**
 * What the PDF viewer (A-56) loads by name while it runs, as `pdfjs/<name>`: the worker, character
 * maps (Thai, Chinese, Japanese, Korean), the standard fonts and the decoders of scanned pages.
 * The app never asks the internet for any of it. The decoders are the plain JavaScript ones, so
 * the Instancer's page rules need no exception for WebAssembly.
 */
function pdfFiles() {
  const files = new Map([
    ["pdf.worker.min.mjs", "legacy/build/pdf.worker.min.mjs"],
    ["LICENSE", "LICENSE"],
  ]);
  for (const dir of ["cmaps", "standard_fonts"]) {
    for (const f of readdirSync(path.join(root, dir))) files.set(`${dir}/${f}`, `${dir}/${f}`);
  }
  for (const f of readdirSync(path.join(root, "wasm"))) {
    if (/_nowasm_fallback\.js$|^LICENSE_(PDFJS_)?(JBIG2|OPENJPEG)$/.test(f)) files.set(`decoders/${f}`, `wasm/${f}`);
  }
  return files;
}

const TYPES = { ".mjs": "text/javascript", ".js": "text/javascript" };

/** Vite plugin: serves the files in dev mode and copies them into the build. */
export function pdfAssets() {
  const files = pdfFiles();
  return {
    name: "gembarq-pdf-assets",
    configureServer(server) {
      server.middlewares.use("/pdfjs", (req, res, next) => {
        const from = files.get(decodeURIComponent((req.url ?? "").split("?")[0]).slice(1));
        if (!from) return next();
        const file = path.join(root, from);
        res.setHeader("Content-Type", TYPES[path.extname(file)] ?? "application/octet-stream");
        res.setHeader("Content-Length", statSync(file).size);
        createReadStream(file).pipe(res);
      });
    },
    generateBundle() {
      for (const [name, from] of files) {
        this.emitFile({ type: "asset", fileName: `pdfjs/${name}`, source: readFileSync(path.join(root, from)) });
      }
    },
  };
}
