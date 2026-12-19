import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Ajv } from "ajv";
import { describe, expect, it } from "vitest";
import { EditEngine, type EditCommand, type WasmEditEngine } from "./edit.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..", "..");
const wasmEntry = path.join(repoRoot, "target", "wasm-pkg", "gembarq_wasm.js");
const requireWasm = process.env["REQUIRE_WASM"] === "1";
const hasWasmPkg = fs.existsSync(wasmEntry);
const editSchemaPath = path.resolve(__dirname, "..", "schema", "edit.v1.schema.json");

interface WasmModule {
  Engine: { new (): WasmEditEngine; legend(): string };
  edit_schema_json(): string;
}

describe("edit contract schema", () => {
  it("validates a command and a rejection", () => {
    const schema = JSON.parse(fs.readFileSync(editSchemaPath, "utf8")) as {
      definitions: Record<string, unknown>;
    };
    const ajv = new Ajv({ allErrors: true, strict: false, validateFormats: false });
    const validate = ajv.compile({
      definitions: schema.definitions,
      $ref: "#/definitions/EditCommand",
    });
    const cmd: EditCommand = {
      kind: "set_prop",
      node: { path: "station:Main/layout/#run", version: 3 },
      prop: "text",
      exprSrc: '"Go"',
    };
    expect(validate(cmd), JSON.stringify(validate.errors)).toBe(true);
    expect(validate({ kind: "set_prop", node: { path: "x" } })).toBe(false);
  });
});

describe.runIf(requireWasm || hasWasmPkg)("gembarq-wasm Engine (Node integration)", () => {
  it("edits a reference app through commands with UTF-16 offsets", () => {
    expect(hasWasmPkg, `WASM package not built at ${wasmEntry}`).toBe(true);
    const req = createRequire(import.meta.url);
    const wasm = req(wasmEntry) as WasmModule;
    expect(JSON.parse(wasm.edit_schema_json())).toEqual(
      JSON.parse(fs.readFileSync(editSchemaPath, "utf8")),
    );
    const engine = new EditEngine(new wasm.Engine());
    const uri = "file:///mes_station_rest.gembarq";
    const src = fs.readFileSync(path.join(repoRoot, "examples", "mes_station_rest.gembarq"), "utf8");
    const snap = engine.open(uri, src);
    expect(snap.parseOk).toBe(true);
    expect(snap.version).toBe(0);
    expect(snap.view.stations.map((s) => s.name)).toEqual(["Login", "ShopFloor"]);
    expect(snap.diagnostics).toHaveLength(0);

    // Set a prop in the Inspector: the text diff touches one line (RFC §13.6 PR-14 goal).
    const res = engine.applyCommand(uri, 0, {
      kind: "set_prop",
      node: { path: "station:Login/layout/#sign_in", version: 0 },
      prop: "text",
      exprSrc: '"เริ่มกะ"',
    });
    expect(res.ok, JSON.stringify(res)).toBe(true);
    if (!res.ok) return;
    expect(res.edits).toHaveLength(1);
    const after = engine.text(uri) ?? "";
    // Offsets are UTF-16: applying the edits with JS string APIs reproduces the new text.
    let patched = src;
    for (const e of [...res.edits].sort((a, b) => b.from - a.from)) {
      patched = patched.slice(0, e.from) + e.insert + patched.slice(e.to);
    }
    expect(patched).toBe(after);
    const changed = src.split("\n").filter((l, i) => l !== after.split("\n")[i]);
    expect(changed).toHaveLength(1);
    expect(res.select?.path).toBe("station:Login/layout/#sign_in");

    // Stale versions are refused.
    const stale = engine.applyCommand(uri, 0, {
      kind: "delete_node",
      node: { path: "station:Login/layout/#badge", version: 0 },
    });
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.reason).toBe("stale_version");

    // Text edits from CodeMirror, then undo with the inverse.
    const t = engine.applyText(uri, 1, [{ from: 0, to: 0, insert: "// hi\n" }]);
    expect(t.ok).toBe(true);
    const u = engine.applyText(uri, 2, [{ from: 0, to: 6, insert: "" }]);
    expect(u.ok).toBe(true);
    expect(engine.text(uri)).toBe(after);

    const fmt = engine.format(uri);
    expect(fmt).toEqual({ ok: true, edits: [] });
    const legend = JSON.parse(wasm.Engine.legend()) as { tokenTypes: string[] };
    expect(legend.tokenTypes).toContain("widget");
  });
});
