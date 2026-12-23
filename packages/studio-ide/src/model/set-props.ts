import type { EditCommand, NodeRef } from "@gembarq/ir-types/edit";
import type { DocumentStore } from "../document/store.js";

/** A setting to write, or to remove (`null`). */
export interface PropChange {
  readonly prop: string;
  readonly exprSrc: string | null;
}

/**
 * Changes several settings of one piece as a single step to undo, titled `title` (A-56). Settings
 * move no piece, so its path stays right; the reference takes the version each change leaves
 * behind. Resolves to an error message or `null`.
 */
export function setProps(
  store: DocumentStore,
  run: (cmd: EditCommand) => Promise<string | null>,
  node: NodeRef,
  changes: readonly PropChange[],
  title: string,
): Promise<string | null> {
  return store.asOneStep(title, async () => {
    let at = node;
    for (const c of changes) {
      const err = await run({ kind: "set_prop", node: at, ...c });
      if (err) return err;
      await store.settled();
      at = { path: node.path, version: store.snapshot.viewVersion };
    }
    return null;
  });
}
