import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Ajv } from "ajv";
import { describe, expect, it } from "vitest";
import { BUILTIN_DESCRIPTORS, IR_VERSION, type IrApp } from "./index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..", "..");
const schemaPath = path.resolve(__dirname, "..", "schema", "ir.v1.schema.json");
const irFixturesDir = path.join(repoRoot, "tests", "fixtures", "ir");

function parseGoldenIrSnapshot(filename: string): { digest: string; ir: IrApp } {
  const raw = fs.readFileSync(path.join(irFixturesDir, filename), "utf8");
  const digestMatch = /^digest:\s*(blake3:[0-9a-f]{64})$/m.exec(raw);
  if (!digestMatch?.[1]) {
    throw new Error(`Missing digest header in ${filename}`);
  }
  const jsonStart = raw.indexOf("\n{");
  if (jsonStart < 0) {
    throw new Error(`Missing JSON body in ${filename}`);
  }
  const ir = JSON.parse(raw.slice(jsonStart + 1)) as IrApp;
  return { digest: digestMatch[1], ir };
}

describe("@gembarq/ir-types", () => {
  it("exports IR_VERSION 1", () => {
    expect(IR_VERSION).toBe(1);
  });

  it("exports built-in v1 behavior and widget descriptors", () => {
    // The descriptor files are the source of truth: one JSON file per behavior.
    const descriptorsDir = path.join(repoRoot, "crates", "gembarq-behaviors", "descriptors");
    const expectedBehaviors = fs
      .readdirSync(path.join(descriptorsDir, "behaviors"))
      .filter((f) => f.endsWith(".json"))
      .map((f) => f.slice(0, -".json".length))
      .sort();
    const widgetsFile = JSON.parse(
      fs.readFileSync(path.join(descriptorsDir, "widgets.json"), "utf8"),
    ) as { widgets: Array<{ kind: string }> };
    expect(expectedBehaviors).toContain("Timer");
    expect(Object.keys(BUILTIN_DESCRIPTORS.behaviors).sort()).toEqual(expectedBehaviors);
    expect(Object.keys(BUILTIN_DESCRIPTORS.widgets).sort()).toEqual(
      widgetsFile.widgets.map((w) => w.kind).sort(),
    );
    expect(BUILTIN_DESCRIPTORS.singletons["audio"]).toBe("AudioCue");
    expect(BUILTIN_DESCRIPTORS.singletons["toast"]).toBe("Toast");
  });

  it("validates both golden reference-app IR snapshots against ir.v1.schema.json", () => {
    const schema = JSON.parse(fs.readFileSync(schemaPath, "utf8")) as Record<string, unknown>;
    const ajv = new Ajv({ allErrors: true, strict: false, validateFormats: false });
    const validate = ajv.compile(schema);

    const expectedDigests = JSON.parse(
      fs.readFileSync(path.join(irFixturesDir, "digests.json"), "utf8"),
    ) as Record<string, string>;

    for (const [exampleRel, snapFile] of [
      ["examples/mes_station_rest.gembarq", "mes_station_rest.snap"],
      ["examples/tool_batch_processor.gembarq", "tool_batch_processor.snap"],
    ] as const) {
      const { digest, ir } = parseGoldenIrSnapshot(snapFile);
      expect(digest).toBe(expectedDigests[exampleRel]);
      const ok = validate(ir);
      expect(ok, JSON.stringify(validate.errors, null, 2)).toBe(true);
      expect(ir.ir_version).toBe(IR_VERSION);
      expect(ir.source_map.file).toBe(exampleRel);
    }

    // Negative test: missing required fields or unknown expression op must fail validation.
    expect(validate({ ir_version: 1 })).toBe(false);
  });
});
