import { describe, expect, it } from "vitest";
import type { ViewModel } from "@gembarq/ir-types/edit";
import { MemoryStudioHost } from "../host.js";
import { LocalEngineClient } from "../engine/client.js";
import { loadWasm, readRepoFile, wasmAvailable } from "../test-utils.js";
import { addAssetFile, assetProblem, assetProp, assetRefs, cleanAssetName, freeAssetName, missingAssets, sizeWords } from "./assets.js";
import { publishChecks } from "./publish-check.js";

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);
const PDF = bytes("%PDF-1.7\nx");

describe("files of the app (A-56)", () => {
  it("gives a new file a name that is safe everywhere", () => {
    expect(cleanAssetName("WI 100 rev.2.pdf")).toBe("WI 100 rev.2.pdf");
    expect(cleanAssetName("คู่มือ.pdf")).toBe("คู่มือ.pdf");
    // Braces would be read as a value inside a text.
    expect(cleanAssetName("C:\\docs\\a{b}:c?.pdf")).toBe("a-b-c-.pdf");
    expect(cleanAssetName(".hidden.pdf")).toBe("hidden.pdf");
    expect(cleanAssetName("...")).toBe("file");
    expect(freeAssetName("a.pdf", ["b.pdf"])).toBe("a.pdf");
    expect(freeAssetName("a.pdf", ["A.PDF", "a-2.pdf"])).toBe("a-3.pdf");
  });

  it("refuses a file of the wrong kind in plain words", () => {
    expect(assetProblem("a.pdf", PDF, "pdf")).toBeNull();
    expect(assetProblem("a.pdf", bytes("PK zip"), "pdf")).toBe("a.pdf is not a PDF file.");
    expect(assetProblem("a.png", bytes("x"), "picture")).toBeNull();
    expect(assetProblem("a.heic", bytes("x"), "picture")).toContain("not a picture");
    expect(assetProp("PdfView", "src")).toBe("pdf");
    expect(assetProp("PdfView", "file")).toBeNull();
    expect(assetProp("Text", "src")).toBeNull();
  });

  it("never replaces a file, and uses the same file once", async () => {
    const host = new MemoryStudioHost();
    const add = (b: Uint8Array): Promise<string> => addAssetFile(host, "/w/app.gembarq", "pdf", "a.pdf", b);
    expect(await add(PDF)).toBe("a.pdf");
    expect(await add(PDF)).toBe("a.pdf");
    expect(await add(bytes("%PDF-1.4\ny"))).toBe("a-2.pdf");
    expect([...host.assets.keys()]).toEqual(["/w/assets/a.pdf", "/w/assets/a-2.pdf"]);
    await expect(add(bytes("no"))).rejects.toThrow("not a PDF");
    host.listAssets = async () => null as never;
    await expect(add(PDF)).rejects.toThrow("desktop Studio");
  });

  it("finds the files the screens name and the ones that are missing", () => {
    const w = (kind: string, src: string | null, children: unknown[] = []) => ({ kind, props: [{ name: "src", exprSrc: src }], children });
    const view = {
      stations: [{ widgets: [w("Panel", null, [w("PdfView", '"wi/a.pdf"'), w("Image", '"assets/logo.png"')]), w("PdfView", '"wi/{local.part}.pdf"'), w("Image", '"http://x/y.png"'), w("PdfView", '""')] }],
    } as unknown as ViewModel;
    // A name made from a value is only known while the app runs.
    expect(assetRefs(view)).toEqual(["wi/a.pdf", "logo.png"]);
    expect(missingAssets(view, [{ path: "logo.png", size: 1 }])).toEqual(["wi/a.pdf"]);
    expect([sizeWords(1), sizeWords(380 * 1024), sizeWords(1.44 * 1024 * 1024), sizeWords(25 * 1024 * 1024)]).toEqual(["1 KB", "380 KB", "1.4 MB", "25 MB"]);
  });

  it("tells before publishing when files would be left out", () => {
    const base = { errors: 0, version: "1.0.0", last: null, endpoints: [], mocks: null };
    const row = (assets?: Parameters<typeof publishChecks>[0]["assets"]) => publishChecks({ ...base, assets }).find((i) => i.id === "assets");
    expect(row()).toBeUndefined();
    expect(row({ used: 2, missing: [], saved: true })?.state).toBe("ok");
    expect(row({ used: 2, missing: ["a.pdf"], saved: true })).toMatchObject({ state: "warn", label: "1 missing file" });
    expect(row({ used: 2, missing: [], saved: false })?.detail).toContain("Save the app first");
  });

  it.runIf(wasmAvailable)("reads the settings of a real app", async () => {
    const text = 'app "A" version "0.1.0" start S {\n  lang = 1\n}\n\nstation S {\n  title = "S"\n\n  layout {\n    PdfView(src: "a b.pdf")\n  }\n}\n';
    const engine = new LocalEngineClient(loadWasm());
    expect(assetRefs((await engine.open("mem://a", text)).view)).toEqual(["a b.pdf"]);
    expect(assetRefs((await engine.open("mem://wi", readRepoFile("examples/work_instructions/work_instructions.gembarq"))).view)).toEqual([]);
  });
});
