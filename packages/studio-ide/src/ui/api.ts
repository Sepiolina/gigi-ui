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
