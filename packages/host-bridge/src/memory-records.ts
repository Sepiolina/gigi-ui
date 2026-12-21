import type { FileHandle, RecordsLoadSpec, RecordsPage, TextFileSpec } from "./types.js";

/** Same rule as the compiler and the station: 1–64 letters, digits, `-` and `_` (A-44). */
export function isPlainRecordFileName(file: string): boolean {
  return /^[A-Za-z0-9_-]{1,64}$/.test(file);
}

/**
 * In-memory record files for hosts without a disk (`FakeHost` in tests, Studio's Preview,
 * A-44). Rows are kept as JSON text, as Gembarq Instancer keeps them, so a row cannot change after it
 * was saved.
 */
export class MemoryRecords {
  private readonly files = new Map<string, string[]>();
  private readonly texts = new Map<string, { readonly name: string; readonly text: string }>();
  private nextTextId = 1;
  /** When set, every call fails with this message (to test error paths). */
  failure: string | null = null;

  /** Rows of `file`, oldest first, parsed back from their JSON text. */
  rows(file: string): unknown[] {
    return (this.files.get(file) ?? []).map((line) => JSON.parse(line) as unknown);
  }

  /** Replaces the rows of `file` (oldest first). */
  seed(file: string, rows: readonly unknown[]): void {
    this.files.set(
      file,
      rows.map((r) => JSON.stringify(r)),
    );
  }

  /** Names of the files that hold rows. */
  fileNames(): string[] {
    return [...this.files.keys()].sort();
  }

  /** Text kept by [`fileCreateText`](MemoryRecords.fileCreateText), by file ID. */
  text(fileId: string): { readonly name: string; readonly text: string } | undefined {
    return this.texts.get(fileId);
  }

  load(spec: RecordsLoadSpec): Promise<RecordsPage> {
    const err = this.check(spec.file);
    if (err) return Promise.reject(err);
    const lines = this.files.get(spec.file) ?? [];
    const limit = Math.max(0, Math.floor(spec.limit));
    const newest = limit === 0 ? [] : lines.slice(-limit).reverse();
    return Promise.resolve({
      rows: newest.map((line) => JSON.parse(line) as unknown),
      count: lines.length,
    });
  }

  append(file: string, row: unknown): Promise<number> {
    const err = this.check(file);
    if (err) return Promise.reject(err);
    const lines = this.files.get(file) ?? [];
    lines.push(JSON.stringify(row));
    this.files.set(file, lines);
    return Promise.resolve(lines.length);
  }

  readAll(file: string): Promise<readonly unknown[]> {
    const err = this.check(file);
    if (err) return Promise.reject(err);
    return Promise.resolve(this.rows(file));
  }

  createText(spec: TextFileSpec): Promise<FileHandle> {
    if (this.failure !== null) return Promise.reject(new Error(this.failure));
    const id = `text-${this.nextTextId++}`;
    this.texts.set(id, { name: spec.name, text: spec.text });
    const size = new TextEncoder().encode(spec.text).length;
    return Promise.resolve({
      id,
      name: spec.name,
      size,
      ...(spec.mime !== undefined ? { mime: spec.mime } : {}),
    });
  }

  private check(file: string): Error | null {
    if (this.failure !== null) return new Error(this.failure);
    if (!isPlainRecordFileName(file)) return new Error(`'${file}' is not a plain record file name`);
    return null;
  }
}
