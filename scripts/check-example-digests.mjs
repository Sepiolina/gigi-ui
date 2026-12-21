#!/usr/bin/env node
/**
 * Builds every reference app listed in `tests/fixtures/ir/digests.json` via `gembarq-c build --digest`
 * and asserts bit-identical cross-OS BLAKE3 digests (RFC-001 §13.1, §13.3).
 * With `--update` (used by `pnpm goldens`) it writes the new digests instead.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const digestsPath = path.join(repoRoot, "tests", "fixtures", "ir", "digests.json");

const expected = JSON.parse(fs.readFileSync(digestsPath, "utf8"));
const update = process.argv.includes("--update");
const actual = {};
let failed = false;

for (const [relPath, expectedDigest] of Object.entries(expected)) {
  const actualDigest = execFileSync(
    "cargo",
    ["run", "-q", "-p", "gembarq-c", "--", "build", "--deny-warnings", "--digest", relPath],
    { cwd: repoRoot, encoding: "utf8" },
  ).trim();
  actual[relPath] = actualDigest;

  if (update) {
    console.log(`${actualDigest === expectedDigest ? "same" : "NEW "} ${relPath} -> ${actualDigest}`);
  } else if (actualDigest !== expectedDigest) {
    console.error(`MISMATCH for ${relPath}:\n  expected: ${expectedDigest}\n  actual:   ${actualDigest}`);
    failed = true;
  } else {
    console.log(`OK ${relPath} -> ${actualDigest}`);
  }
}

if (update) {
  fs.writeFileSync(digestsPath, `${JSON.stringify(actual, null, 2)}\n`);
}

if (failed) {
  process.exit(1);
}
