/** Folders on the client PC (A-60): which ones a piece can show, and how each PC sets them up. */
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
  return new RegExp(`\\b${b.name}\\s*\\.\\s*save(?:_text)?\\s*\\(`).test(source);
}

/** Lines for `instancer.toml` on each client PC. */
export function folderSetup(name: string, saves: boolean): string {
  const path = `'D:\\${name}'`;
  return `[folders]\n${name} = ${saves ? `{ path = ${path}, write = true }` : path}`;
}
