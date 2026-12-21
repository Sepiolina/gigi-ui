import type { EditCommand, NodeRef } from "@gembarq/ir-types/edit";
import type { PickItem } from "../model/catalog.js";
import type { StmtSlot } from "../model/sheet.js";

/** What every Event Sheet row needs (one object per sheet, shared down the row tree). */
export interface SheetCtx {
  /** Visual editing is off while the text has syntax errors (D-03). */
  readonly readOnly: boolean;
  /** Path of the selected node (tree, Inspector and text view follow it). */
  readonly selected: string | null;
  /** Sends a command; resolves to an error message or `null`. */
  run(cmd: EditCommand): Promise<string | null>;
  select(path: string): void;
  /** Actions the "+ Action" picker offers in this sheet's scope. */
  actions: readonly PickItem[];
  /** Conditions the "+ condition" picker offers under an event with this trigger (A-45). */
  conditions(triggerSrc: string | null): readonly PickItem[];
  /** Statement being dragged, and where it would land. */
  drag: { readonly node: NodeRef; readonly from: StmtSlot } | null;
  dropAt: StmtSlot | null;
  /** Drops the dragged statement at `dropAt`. */
  drop(): Promise<void>;
}
