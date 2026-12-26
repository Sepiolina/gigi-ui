// The version of Gembarq, in every file that has to name it (A-77).
//
//   node scripts/version.mjs              prints it; fails if the files do not agree
//   node scripts/version.mjs 1.1.0        writes it everywhere
//   node scripts/version.mjs --tag v1.1.0-preview.2
//                                         fails unless the tag is a release of this version
//
// The first place is `[workspace.package] version` in Cargo.toml. The versions of apps
// (`app "…" version "…"`) are something else and are never touched.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const V = String.raw`(\d+\.\d+\.\d+)`;

/** `[file, pattern]`; the first group of every match is the version. */
function places() {
  const packages = ["package.json"];
  for (const group of ["apps", "packages"]) {
    for (const name of readdirSync(join(root, group))) packages.push(`${group}/${name}/package.json`);
  }
  const own = new RegExp(String.raw`^gembarq-[a-z-]+ = \{ path = "[^"]+", version = "${V}"`, "gm");
  return [
    ["Cargo.toml", new RegExp(String.raw`^version = "${V}"`, "gm")],
    ["Cargo.toml", own],
    ["apps/instancer-tauri/src-tauri/Cargo.toml", own],
    ["apps/instancer-tauri/src-tauri/tauri.conf.json", new RegExp(String.raw`^  "version": "${V}"`, "gm")],
    ["apps/studio-tauri/src-tauri/tauri.conf.json", new RegExp(String.raw`^  "version": "${V}"`, "gm")],
    ...packages.filter((f) => existsSync(join(root, f))).map((f) => [f, new RegExp(String.raw`^  "version": "${V}"`, "gm")]),
  ];
}

function fail(text) {
  console.error(text);
  process.exit(1);
}

const [arg, tag] = process.argv.slice(2);
const read = (file) => readFileSync(join(root, file), "utf8");

if (arg && arg !== "--tag") {
  if (!/^\d+\.\d+\.\d+$/.test(arg)) fail(`${arg} is not a version such as 1.1.0. A preview keeps the version it is a preview of; only its tag has -preview.1.`);
  for (const [file, pattern] of places()) {
    writeFileSync(join(root, file), read(file).replace(pattern, (whole, old) => whole.replace(old, arg)));
  }
  execFileSync("cargo", ["update", "--workspace", "--offline"], { cwd: root, stdio: "inherit" });
}

const found = places().flatMap(([file, pattern]) => {
  const all = [...read(file).matchAll(pattern)].map((m) => [file, m[1]]);
  return all.length > 0 ? all : [[file, "none"]];
});
const version = found[0][1];
const other = found.filter(([, v]) => v !== version);
if (other.length > 0) fail(`Cargo.toml says ${version}, but:\n${other.map(([f, v]) => `  ${f}: ${v}`).join("\n")}\nRun: node scripts/version.mjs ${version}`);

if (arg === "--tag") {
  const m = /^v(\d+\.\d+\.\d+)(-[0-9A-Za-z.-]+)?$/.exec(tag ?? "");
  if (!m) fail(`${tag} is not a tag such as v1.1.0 or v1.1.0-preview.1.`);
  if (m[1] !== version) fail(`${tag} does not fit: the files say ${version}. Run: node scripts/version.mjs ${m[1]}, and merge that first.`);
  if (!m[2] && !existsSync(join(root, `docs/releases/${tag}.md`))) fail(`docs/releases/${tag}.md is missing. Studio shows it to people as what is new.`);
}
console.log(version);
