import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Ajv } from "ajv";
import { describe, expect, it } from "vitest";
import { BUILTIN_DESCRIPTORS, type IrApp } from "./index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..", "..");
const wasmEntry = path.join(repoRoot, "target", "wasm-pkg", "gembarq_wasm.js");
const requireWasm = process.env["REQUIRE_WASM"] === "1";
const hasWasmPkg = fs.existsSync(wasmEntry);

interface WasmCompilerModule {
  versions_json(): string;
  parse_json(source: string): string;
  format_json(source: string): string;
  check_json(source: string): string;
  build_json(source: string, sourceFile: string): string;
  ir_schema_json(): string;
  descriptors_json(): string;
}

function loadWasm(): WasmCompilerModule {
  const req = createRequire(import.meta.url);
  return req(wasmEntry) as WasmCompilerModule;
}

describe.runIf(requireWasm || hasWasmPkg)("gembarq-wasm (Node integration)", () => {
  it("compiles, checks, formats, and matches golden digests for both reference apps", () => {
    expect(hasWasmPkg, `WASM package not built at ${wasmEntry}`).toBe(true);
    const wasm = loadWasm();

    const versions = JSON.parse(wasm.versions_json()) as {
      lang_version: number;
      ir_version: number;
      behavior_count: number;
    };
    expect(versions.lang_version).toBe(1);
    expect(versions.ir_version).toBe(1);
    expect(versions.behavior_count).toBe(Object.keys(BUILTIN_DESCRIPTORS.behaviors).length);

    const schema = JSON.parse(wasm.ir_schema_json()) as Record<string, unknown>;
    const ajv = new Ajv({ allErrors: true, strict: false, validateFormats: false });
    const validate = ajv.compile(schema);

    const expectedDigests = JSON.parse(
      fs.readFileSync(path.join(repoRoot, "tests", "fixtures", "ir", "digests.json"), "utf8"),
    ) as Record<string, string>;

    for (const rel of [
      "examples/mes_station_rest.gembarq",
      "examples/tool_batch_processor.gembarq",
      "examples/guided_entry.gembarq",
      "examples/torque_log.gembarq",
      "examples/packing_alerts.gembarq",
      "examples/log_files.gembarq",
      "examples/report_reader.gembarq",
      "examples/shared_results.gembarq",
      "examples/rest_orders.gembarq",
      "examples/work_instructions/work_instructions.gembarq",
      "examples/part_picker/part_picker.gembarq",
    ]) {
      const src = fs.readFileSync(path.join(repoRoot, rel), "utf8");

      const parsed = JSON.parse(wasm.parse_json(src)) as { ok: boolean; syntax_errors: unknown[] };
      expect(parsed.ok).toBe(true);
      expect(parsed.syntax_errors).toHaveLength(0);

      const formatted = JSON.parse(wasm.format_json(src)) as { ok: boolean; formatted: string };
      expect(formatted.ok).toBe(true);
      expect(formatted.formatted).toBe(src);

      const checked = JSON.parse(wasm.check_json(src)) as {
        ok: boolean;
        error_count: number;
        warning_count: number;
      };
      expect(checked.ok).toBe(true);
      expect(checked.error_count).toBe(0);
      expect(checked.warning_count).toBe(0);

      const built = JSON.parse(wasm.build_json(src, rel)) as {
        ok: boolean;
        ir: IrApp;
        canonical_json: string;
        digest: string;
      };
      expect(built.ok).toBe(true);
      expect(built.digest).toBe(expectedDigests[rel]);
      expect(validate(built.ir), JSON.stringify(validate.errors, null, 2)).toBe(true);
    }

    // Verify diagnostics + FixIt are returned through WASM on invalid source.
    const invalidSrc = fs.readFileSync(
      path.join(repoRoot, "tests", "fixtures", "sema", "fail_e3001_exhaustiveness.gembarq"),
      "utf8",
    );
    const badCheck = JSON.parse(wasm.check_json(invalidSrc)) as {
      ok: boolean;
      error_count: number;
      diagnostics: Array<{ code: string; fixits: unknown[] }>;
    };
    expect(badCheck.ok).toBe(false);
    expect(badCheck.error_count).toBeGreaterThan(0);
    expect(badCheck.diagnostics.some((d) => d.code === "E3001" && d.fixits.length > 0)).toBe(true);

    const desc = JSON.parse(wasm.descriptors_json()) as {
      behaviors: Record<string, unknown>;
      widgets: Record<string, unknown>;
    };
    expect(Object.keys(desc.behaviors).sort()).toEqual(
      Object.keys(BUILTIN_DESCRIPTORS.behaviors).sort(),
    );
    expect(Object.keys(desc.widgets).sort()).toEqual(
      Object.keys(BUILTIN_DESCRIPTORS.widgets).sort(),
    );
  });
});
