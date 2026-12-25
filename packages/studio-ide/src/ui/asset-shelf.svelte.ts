import { tr } from "../i18n/index.js";
import { getContext, setContext } from "svelte";
import type { AssetFile, StudioHost } from "../host.js";
import { addAssetFile, type AssetKind } from "../model/assets.js";

/** Files in the open app's `assets` folder, shared by the canvas and the Inspector (A-56). */
export class AssetShelf {
  /** `null` while they are not known, or where this host cannot reach the folder. */
  files = $state.raw<readonly AssetFile[] | null>(null);

  constructor(
    /** The host and path of the open app; `null` when none is open. */
    private readonly app: () => { readonly host: StudioHost; readonly path: string } | null,
  ) {}

  /** Reads the folder again (an app was opened, or files may have been put there by hand). */
  async refresh(): Promise<void> {
    const app = this.app();
    let files: readonly AssetFile[] | null = null;
    try {
      files = (await app?.host.listAssets?.(app.path)) ?? null;
    } catch {
      // Shown as "can't be reached" where a file is picked.
    }
    const now = this.app();
    if (now?.path === app?.path && now?.host === app?.host) this.files = files;
  }

  /** Adds a picked file; resolves to its path in the folder. Rejects with a plain sentence. */
  async add(kind: AssetKind, file: File): Promise<string> {
    const app = this.app();
    if (!app) throw new Error(tr("Open an app first."));
    const path = await addAssetFile(app.host, app.path, kind, file.name, new Uint8Array(await file.arrayBuffer()));
    await this.refresh();
    return path;
  }
}

const KEY = Symbol("gembarq.assets");

export function setAssetShelf(shelf: AssetShelf): void {
  setContext(KEY, shelf);
}

export function getAssetShelf(): AssetShelf | undefined {
  return getContext<AssetShelf | undefined>(KEY);
}
