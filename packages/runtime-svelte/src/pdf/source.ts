import type { DocumentSource } from "@gembarq/host-bridge";
import { isFileValue, type RuntimeValue } from "@gembarq/runtime-core";

/**
 * An asset's name as the package knows it: forward slashes, no `./` or `assets/` in front, which
 * authors tend to write. `null` for a web address, an absolute path or a name that leaves the
 * folder.
 */
export function assetPath(src: string): string | null {
  const path = src
    .trim()
    .replace(/\\/g, "/")
    .replace(/^(?:\.\/)+/, "")
    .replace(/^assets\//, "");
  if (/^[a-z][a-z0-9+.-]*:/i.test(path) || path.split("/").some((s) => s === "" || s === "." || s === "..")) return null;
  return path;
}

/** What a `PdfView` shows: `file` while it has one, else `src`, else nothing. */
export function documentSource(file: RuntimeValue | undefined, src: string): DocumentSource | { readonly kind: "bad"; readonly src: string } | null {
  if (file !== undefined && isFileValue(file)) return { kind: "file", fileId: file.handle.id };
  if (src.trim() === "") return null;
  const path = assetPath(src);
  return path === null ? { kind: "bad", src } : { kind: "asset", path };
}

/** Stays the same while the same document should stay open. */
export function sourceKey(s: ReturnType<typeof documentSource>): string {
  return s === null ? "" : s.kind === "file" ? `file:${s.fileId}` : s.kind === "asset" ? `asset:${s.path}` : `bad:${s.src}`;
}
