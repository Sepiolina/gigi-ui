import { getContext, setContext } from "svelte";
import type { DiagnosticView } from "@gembarq/ir-types/edit";
import type { PlacedProblems } from "../model/problems.js";

/** Problems placed on nodes, shared with every pane that draws a red dot (A-33). */
export interface ProblemsCtx {
  readonly placed: PlacedProblems;
  /** Applies fix-it `index` of `d`. */
  fix(d: DiagnosticView, index: number): void;
  /** Shows `d` in the code view. */
  reveal(d: DiagnosticView): void;
  /** Opens the explanation of `d`'s code (A-36). */
  explain?(d: DiagnosticView): void;
  /** Whether the helper can try to fix `d` (A-36); absent when the helper is not available. */
  readonly canAskHelper?: ((d: DiagnosticView) => boolean) | undefined;
  /** Opens the helper on the event that holds `d` (A-36). */
  askHelper?(d: DiagnosticView): void;
}

const KEY = Symbol("gembarq.problems");

export function setProblemsCtx(ctx: ProblemsCtx): void {
  setContext(KEY, ctx);
}

export function getProblemsCtx(): ProblemsCtx | undefined {
  return getContext<ProblemsCtx | undefined>(KEY);
}
