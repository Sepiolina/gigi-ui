import type { StateFieldSpec, StationView, ViewModel, WidgetSpec, WidgetView } from "@gembarq/ir-types/edit";
import { eachWidget } from "./catalog.js";
import { namesTaken } from "./starters.js";
import { freeName } from "./templates.js";

/** A copy of a piece, and the values it keeps for itself. */
export interface PieceCopy {
  readonly widget: WidgetSpec;
  readonly fields: readonly StateFieldSpec[];
}

/**
 * A copy of `w` and everything in it, with names of its own (A-67). A box to fill in gets a value
 * of its own too: with the shared one, typing in the copy would change the original.
 */
export function copyPiece(w: WidgetView, view: ViewModel, s: StationView): PieceCopy {
  const taken = namesTaken(view, s);
  const free = (name: string): string => {
    const next = freeName(name.replace(/\d+$/, "") || name, taken);
    taken.add(next);
    return next;
  };
  const inside = eachWidget([w]);
  const names = new Map(inside.flatMap((x) => (x.id ? [[x.id, free(x.id)] as const] : [])));
  const values = new Map<string, string>();
  const fields: StateFieldSpec[] = [];
  for (const x of inside) {
    const old = /^local\.([A-Za-z_]\w*)$/.exec(x.props.find((p) => p.name === "bind")?.exprSrc.trim() ?? "")?.[1];
    const field = old && !values.has(old) ? s.locals.find((f) => f.name === old) : undefined;
    if (!field) continue;
    // The value of a box usually has the name of the box: the two stay the same in the copy.
    const name = (x.id === field.name && names.get(x.id)) || free(field.name);
    values.set(field.name, name);
    fields.push({ name, typeSrc: field.typeSrc, initSrc: field.initSrc ?? "", ...(field.writableBy ? { writableBy: field.writableBy } : {}) });
  }
  const own = (src: string): string => src.replace(/\blocal\.([A-Za-z_]\w*)/g, (all, name: string) => (values.has(name) ? `local.${values.get(name)}` : all));
  const copy = (x: WidgetView): WidgetSpec => ({
    kind: x.kind,
    ...(x.id ? { id: names.get(x.id)! } : {}),
    props: x.props.map((p) => ({ name: p.name, exprSrc: own(p.exprSrc) })),
    children: x.children.map(copy),
  });
  return { widget: copy(w), fields };
}
