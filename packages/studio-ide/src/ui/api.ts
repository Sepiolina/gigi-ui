import type { DocumentStore } from "../document/store.js";
import type { StudioFile } from "../host.js";

/** Handle on a mounted `Studio` for the desktop shell and end-to-end tests. */
export interface StudioApi {
  /** The open document, if any. */
  readonly store: DocumentStore | null;
  readonly file: StudioFile | null;
  open(file: StudioFile): Promise<void>;
  /** Saves to the current path; `false` on conflict or error. */
  save(): Promise<boolean>;
  /** Selects a node by semantic path (tree, Inspector and text view follow). */
  select(path: string): void;
  /**
   * Asks Save / Don't save / Cancel when there are unsaved changes (A-32). Resolves `true`
   * when the window may close (saved, discarded, or nothing to save).
   */
  confirmClose(): Promise<boolean>;
}

/** A reference app offered on the welcome screen (A-33). It opens as an unsaved copy. */
export interface StudioExample {
  /** File stem (`mes_station_rest`). */
  readonly id: string;
  readonly title: string;
  /** One line on what it shows. */
  readonly blurb: string;
  /** Source text and, if it has one, its `<id>.mocks.json`. */
  load(): Promise<{
    readonly source: string;
    readonly mocks?: string | undefined;
    /** Its `<id>.tests.json` (A-66). */
    readonly tests?: string | undefined;
    /** Files of its `assets` folder, by path (A-56). */
    readonly assets?: Readonly<Record<string, Uint8Array>> | undefined;
  }>;
}
