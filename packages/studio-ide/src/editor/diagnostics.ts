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
    const help = d.help ? `\nFix: ${d.help}` : "";
    const notes = d.notes?.length ? `\n${d.notes.join("\n")}` : "";
    return {
      from,
      to,
      severity: d.severity === "warning" ? "warning" : "error",
      source: d.code,
      message: d.message + help + notes,
      actions: (d.fixits ?? []).map((name, i) => ({
        name,
        apply: () => applyFix(d.id, i),
      })),
    };
  });
}
