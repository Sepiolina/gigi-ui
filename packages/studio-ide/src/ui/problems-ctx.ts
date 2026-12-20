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
}

const KEY = Symbol("gembarq.problems");

export function setProblemsCtx(ctx: ProblemsCtx): void {
  setContext(KEY, ctx);
}

export function getProblemsCtx(): ProblemsCtx | undefined {
  return getContext<ProblemsCtx | undefined>(KEY);
}
