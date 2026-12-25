import { message, tr } from "../i18n/index.js";
import type { Diagnostic } from "@codemirror/lint";
import type { DiagnosticView } from "@gembarq/ir-types/edit";

/**
 * Converts snapshot diagnostics into CodeMirror lint diagnostics. Each fix-it becomes a quick
 * fix action that calls `applyFix(diagnosticId, fixIndex)` (an `apply_fixit` command, so it is
 * one undo step like any other command).
 */
export function toLintDiagnostics(
  diagnostics: readonly DiagnosticView[],
  docLength: number,
  applyFix: (diagnosticId: string, fixIndex: number) => void,
): Diagnostic[] {
  return diagnostics.map((d) => {
    const from = Math.min(d.span.from, docLength);
    const to = Math.min(Math.max(d.span.to, from), docLength);
    const help = d.help ? `\n${tr("Fix: {1}", message(d.help))}` : "";
    const notes = d.notes?.length ? `\n${d.notes.map(message).join("\n")}` : "";
    return {
      from,
      to,
      severity: d.severity === "warning" ? "warning" : "error",
      source: d.code,
      message: message(d.message) + help + notes,
      actions: (d.fixits ?? []).map((name, i) => ({
        name: message(name),
        apply: () => applyFix(d.id, i),
      })),
    };
  });
}
