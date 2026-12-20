import type { FileHandle } from "@gembarq/host-bridge";

/** Bounding rectangle used for DPI-aware `FileDropZone` hit-testing (RFC-001 §10.5). */
export interface DropZoneRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** Mounted `FileDropZone` entry registered for OS-level Tauri file drops. */
export interface RegisteredDropZone {
  readonly widgetId: number;
  readonly accept: readonly string[];
  readonly multiple: boolean;
  getRect(): DropZoneRect;
  onDrop(files: readonly FileHandle[]): void;
}

/** Returns `true` if `fileName` satisfies the `accept` extension list (empty list accepts all). */
export function matchesAcceptExtensions(fileName: string, accept: readonly string[]): boolean {
  if (accept.length === 0) return true;
  const lower = fileName.toLowerCase();
  return accept.some((ext) => {
    const norm = ext.toLowerCase().trim();
    if (norm === "*" || norm === "*/*") return true;
    return lower.endsWith(norm.startsWith(".") ? norm : `.${norm}`);
  });
}

/**
 * Tracks mounted `FileDropZone` widgets and routes OS window drops `(x, y)` (DPI-scaled)
 * to the matching drop zone with extension filtering (RFC-001 §10.5).
 */
export class FileDropZoneRegistry {
  private readonly zones = new Map<number, RegisteredDropZone>();

  register(zone: RegisteredDropZone): () => void {
    this.zones.set(zone.widgetId, zone);
    return () => {
      this.zones.delete(zone.widgetId);
    };
  }

  /**
   * Hit-tests physical/logical drop coordinates `(x, y)` (dividing by `devicePixelRatio` when
   * `coordinatesArePhysical` is true) and delivers filtered `FileHandle`s to the matching zone.
   */
  dispatchOsDrop(
    x: number,
    y: number,
    files: readonly FileHandle[],
    devicePixelRatio = 1,
    coordinatesArePhysical = false,
  ): number | null {
    const scale = coordinatesArePhysical && devicePixelRatio > 0 ? devicePixelRatio : 1;
    const lx = x / scale;
    const ly = y / scale;

    for (const zone of this.zones.values()) {
      const r = zone.getRect();
      if (lx >= r.left && lx <= r.right && ly >= r.top && ly <= r.bottom) {
        const filtered = files.filter((f) => matchesAcceptExtensions(f.name, zone.accept));
        if (filtered.length === 0) return null;
        const delivered = zone.multiple ? filtered : filtered.slice(0, 1);
        zone.onDrop(delivered);
        return zone.widgetId;
      }
    }
    return null;
  }
}
