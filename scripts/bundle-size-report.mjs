#!/usr/bin/env node
// Lists Gembarq Instancer installer bundles with their sizes (RFC-001 §13.1 `bundle` job).
// Usage: node scripts/bundle-size-report.mjs <bundle dir>
// Writes a Markdown table to stdout and, in GitHub Actions, to the job summary.
import fs from "node:fs";
import path from "node:path";

const root = process.argv[2] ?? "target/release/bundle";
const KINDS = new Set([".exe", ".msi", ".deb", ".AppImage"]);

// Installers sit directly in `<root>/<format>/` (helper tools in deeper folders are skipped).
function list(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .flatMap((d) =>
      fs
        .readdirSync(path.join(dir, d.name), { withFileTypes: true })
        .filter((e) => e.isFile() && KINDS.has(path.extname(e.name)))
        .map((e) => path.join(dir, d.name, e.name)),
    );
}

const files = list(root);
if (files.length === 0) {
  console.error(`no bundles found under ${root}`);
  process.exit(1);
}
const mib = (n) => (n / (1024 * 1024)).toFixed(2);
const lines = [
  "### Gembarq Instancer bundles",
  "",
  "| Bundle | Size (MiB) |",
  "|---|---:|",
  ...files.map((f) => `| \`${path.relative(root, f)}\` | ${mib(fs.statSync(f).size)} |`),
  "",
];
const md = lines.join("\n");
console.log(md);
if (process.env.GITHUB_STEP_SUMMARY) {
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`);
}
