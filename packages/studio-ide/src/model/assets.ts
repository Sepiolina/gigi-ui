/**
 * The `assets` folder of an app (A-56): the PDFs and pictures its screens show. Which settings
 * name such a file, what a new file is called, and which files are missing. Pure: no DOM.
 */
import { texts, tr } from "../i18n/index.js";
import type { ViewModel, WidgetView } from "@gembarq/ir-types/edit";
import { assetPath } from "@gembarq/runtime-svelte";
import type { AssetFile, StudioHost } from "../host.js";
import { propFormat } from "./own-look.js";
import { plainWords } from "./starters.js";

export type AssetKind = "pdf" | "picture";

/** Largest file Studio adds. */
export const MAX_ASSET_BYTES = 200 * 1024 * 1024;

const EXTENSIONS: Readonly<Record<AssetKind, readonly string[]>> = {
  pdf: ["pdf"],
  picture: ["png", "jpg", "jpeg", "svg", "webp", "gif"],
};

/** What each kind is called on buttons and in messages. */
export const ASSET_WORDS: Readonly<Record<AssetKind, { readonly one: string; readonly pick: string; readonly accept: string }>> = texts(["one", "pick"], {
  pdf: { one: "PDF", pick: "Choose a PDF", accept: ".pdf,application/pdf" },
  picture: { one: "picture", pick: "Choose a picture", accept: EXTENSIONS.picture.map((e) => `.${e}`).join(",") },
});

/** The kind of file setting `prop` of a `widget` names, or `null` if it names none. */
export function assetProp(widget: string | undefined, prop: string): AssetKind | null {
  const format = propFormat(widget, prop);
  return format === "pdf" || format === "picture" ? format : null;
}

function extension(path: string): string {
  return /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";
}

export function isAssetKind(path: string, kind: AssetKind): boolean {
  return EXTENSIONS[kind].includes(extension(path));
}

/** A picked file's name without characters that Windows, a package or `.gembarq` text would trip on. */
export function cleanAssetName(name: string): string {
  const clean = (name.split(/[\\/]/).pop() ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f"*:<>?|{}\\]+/g, "-")
    .replace(/^[.\s]+|[.\s]+$/g, "");
  return clean || "file";
}

/** `name`, or `name-2`, `name-3`… when the folder has one already. Case does not count on Windows. */
export function freeAssetName(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map((t) => t.toLowerCase()));
  const dot = name.lastIndexOf(".");
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  let out = name;
  for (let n = 2; used.has(out.toLowerCase()); n++) out = `${stem}-${n}${ext}`;
  return out;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** Why `bytes` cannot be used as a `kind`, or `null`. */
export function assetProblem(name: string, bytes: Uint8Array, kind: AssetKind): string | null {
  if (bytes.length > MAX_ASSET_BYTES) return tr("{1} is larger than 200 MB.", name);
  if (kind === "picture") return isAssetKind(name, kind) ? null : tr("{1} is not a picture Gembarq can show ({2}).", name, EXTENSIONS.picture.join(", "));
  // A PDF may have a few bytes of something else before its mark.
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 1024));
  return isAssetKind(name, kind) && head.includes("%PDF-") ? null : tr("{1} is not a PDF file.", name);
}

/**
 * Puts a picked file in the app's folder and returns its path there. The same file picked again
 * is used as it is; another file with a taken name gets a new name, so nothing is replaced.
 */
export async function addAssetFile(host: StudioHost, sourcePath: string, kind: AssetKind, fileName: string, bytes: Uint8Array): Promise<string> {
  const name = cleanAssetName(fileName);
  const problem = assetProblem(name, bytes, kind);
  if (problem) throw new Error(problem);
  const files = (await host.listAssets?.(sourcePath)) ?? null;
  if (!files || !host.addAsset) throw new Error(tr("Files can't be added here. Open the app in the desktop Studio."));
  const same = files.find((f) => f.path === name && f.size === bytes.length);
  if (same) {
    const old = await host.readAsset?.(sourcePath, name);
    if (old && sameBytes(old, bytes)) return name;
  }
  const path = freeAssetName(name, files.map((f) => f.path));
  await host.addAsset(sourcePath, path, bytes);
  return path;
}

/** Files that settings of the app name in plain words, in the order they appear. */
export function assetRefs(view: ViewModel): string[] {
  const out = new Set<string>();
  const walk = (list: readonly WidgetView[]): void => {
    for (const w of list) {
      for (const p of w.props) {
        const words = assetProp(w.kind, p.name) && p.exprSrc !== null ? plainWords(p.exprSrc) : null;
        const path = words ? assetPath(words) : null;
        if (path) out.add(path);
      }
      walk(w.children);
    }
  };
  for (const s of view.stations) walk(s.widgets);
  return [...out];
}

/** Files the app names that its folder does not have. */
export function missingAssets(view: ViewModel, files: readonly AssetFile[]): string[] {
  const have = new Set(files.map((f) => f.path));
  return assetRefs(view).filter((p) => !have.has(p));
}

/** `1.4 MB`, `380 KB`. */
export function sizeWords(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
