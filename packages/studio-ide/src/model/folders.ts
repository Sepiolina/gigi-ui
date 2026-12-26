/** Folders on the client PC (A-60): which ones a piece can show, and how each PC sets them up. */
import { tr } from "../i18n/index.js";
import type { BehaviorView, StationView, ViewModel } from "@gembarq/ir-types/edit";

/** `Folder` of `Behavior<Folder>`, or `null` for other types. */
export function behaviorType(ty: string | undefined): string | null {
  return /^(?:Expr<)?Behavior<(\w+)>>?$/.exec(ty ?? "")?.[1] ?? null;
}

/** Behaviors of `kind` that a screen can use, its own first. */
export function behaviorsOf(view: ViewModel, station: StationView | null, kind: string): BehaviorView[] {
  return [...(station?.behaviors ?? []), ...view.behaviors].filter((b) => b.kind === kind);
}

const textOf = (src: string | null | undefined): string => /^"([^"{}\\]*)"$/.exec(src ?? "")?.[1] ?? "";

/** The name that client PCs know the folder of `b` by. */
export function folderName(b: BehaviorView): string {
  return textOf(b.props.find((p) => p.name === "folder")?.exprSrc);
}

/** Whether the app saves files in the folder that `b` names. */
export function savesIn(source: string, b: BehaviorView): boolean {
  return new RegExp(`\\b${b.name}\\s*\\.\\s*(?:save|save_text|add_line|make_folder)\\s*\\(`).test(source);
}

/** Whether what `b` saves waits on the PC while the folder is away (A-76). */
export function keepsFiles(b: BehaviorView): boolean {
  return textOf(b.props.find((p) => p.name === "when_away")?.exprSrc) === "keep";
}

/** Where the files of `b` end up, as an example: `2026-12-26\\LINE1_result.csv`; `null` without a prefix or dates. */
export function exampleName(b: BehaviorView): string | null {
  const text = (name: string): string => textOf(b.props.find((p) => p.name === name)?.exprSrc);
  const dated = { day: "2026-12-26", month: "2026-12", year: "2026" }[text("new_folder")];
  const prefix = text("prefix");
  return dated || prefix ? `${folderName(b)}\\${dated ? `${dated}\\` : ""}${prefix}${tr("result")}.csv` : null;
}

/** Lines for `instancer.toml` on each client PC. */
export function folderSetup(name: string, saves: boolean): string {
  const path = `'D:\\${name}'`;
  return `[folders]\n${name} = ${saves ? `{ path = ${path}, write = true }` : path}`;
}
