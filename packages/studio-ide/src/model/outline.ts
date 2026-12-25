import { tr } from "../i18n/index.js";
import type {
  BehaviorView,
  EventView,
  FieldView,
  NodeRef,
  Span,
  StationView,
  ViewModel,
  WidgetView,
} from "@gembarq/ir-types/edit";
import { nameWords, pieceTitle } from "./catalog.js";
import { typeWords } from "./complete.js";

/** What an Inspector shows for a selected node. */
export type Selection =
  | { readonly kind: "app"; readonly node: NodeRef; readonly span: Span }
  | { readonly kind: "station"; readonly station: StationView }
  | { readonly kind: "widget"; readonly widget: WidgetView; readonly station: string }
  | {
      readonly kind: "behavior";
      readonly behavior: BehaviorView;
      /** `"app"` or the station name. */
      readonly scope: string;
    }
  | {
      readonly kind: "field";
      readonly field: FieldView;
      /** `"config"`, `"global"`, or the station name for a `local` field. */
      readonly scope: string;
    }
  | { readonly kind: "event"; readonly event: EventView; readonly scope: string }
  | { readonly kind: "decl"; readonly node: NodeRef; readonly span: Span; readonly name: string; readonly what: string };

/**
 * Something to add from a heading's + button (A-39): the Inspector shows the matching form.
 * `scope` is `"global"` / `"app"` or a station name.
 */
export type AddTarget =
  | { readonly what: "field"; readonly scope: string }
  | { readonly what: "behavior"; readonly scope: string }
  /** A server connection: Studio opens its form (A-49). */
  | { readonly what: "server"; readonly scope: "app" };

/** The + button's words for an add target; `here` where the screen it goes to is clear. */
export function addLabel(t: AddTarget, here = false): string {
  if (t.what === "server") return tr("Connect to a server");
  if (t.what === "field") return t.scope === "global" ? tr("Add an app value") : here ? tr("Add a value") : tr("Add a value to {1}", t.scope);
  return t.scope === "app" ? tr("Add an app device or timer") : here ? tr("Add a device or timer") : tr("Add a device or timer to {1}", t.scope);
}

/** A row of the project tree. */
export interface OutlineItem {
  /** Unique key: the node path, or `group:<…>` for headings. */
  readonly key: string;
  readonly label: string;
  readonly detail?: string;
  /** The code behind a label in words: shown on hover and found by the filter. */
  readonly hint?: string;
  /** Icon / styling hint. */
  readonly kind: string;
  /** Path of the node this row selects (headings have none). */
  readonly path?: string;
  readonly span?: Span;
  readonly children: readonly OutlineItem[];
  /** Widget kind, for its picture. */
  readonly widget?: string;
  /** A heading's + button (A-39). */
  readonly add?: AddTarget;
}

/** A heading; it is left out while empty, so a small app shows a short outline (A-53). */
function group(key: string, label: string, children: OutlineItem[], add?: AddTarget): OutlineItem[] {
  if (!children.length) return [];
  return [{ key: `group:${key}`, label, kind: "group", children, ...(add ? { add } : {}) }];
}

function fieldItem(f: FieldView, kind: string): OutlineItem {
  return { key: f.node.path, label: f.name, detail: typeWords(f.typeSrc), hint: f.typeSrc, kind, path: f.node.path, span: f.span, children: [] };
}

function behaviorItem(b: BehaviorView): OutlineItem {
  return { key: b.node.path, label: b.name, detail: b.kind, kind: "behavior", path: b.node.path, span: b.span, children: [] };
}

function eventItem(e: EventView): OutlineItem {
  return {
    key: e.node.path,
    label: e.triggerWords || e.triggerSrc,
    hint: `${e.triggerSrc}${e.label ? ` as ${e.label}` : ""}`,
    kind: "event",
    path: e.node.path,
    span: e.span,
    children: [],
  };
}

function widgetItem(w: WidgetView): OutlineItem {
  return {
    key: w.node.path,
    label: pieceTitle(w),
    kind: "widget",
    widget: w.kind,
    path: w.node.path,
    span: w.span,
    children: w.children.map(widgetItem),
  };
}

function stationItem(s: StationView): OutlineItem {
  const children = [
    ...group(`${s.name}/local`, tr("Values"), s.locals.map((f) => fieldItem(f, "local")), { what: "field", scope: s.name }),
    ...group(`${s.name}/behaviors`, tr("Devices and timers"), s.behaviors.map(behaviorItem), { what: "behavior", scope: s.name }),
    ...group(`${s.name}/layout`, tr("On the screen"), s.widgets.map(widgetItem)),
    ...group(`${s.name}/events`, tr("What happens"), s.events.map(eventItem)),
  ];
  return { key: s.node.path, label: s.name, kind: "station", path: s.node.path, span: s.span, children };
}

/** Things the app can get that it has none of yet: the outline offers them below the tree (A-53). */
export function addableToApp(view: ViewModel): AddTarget[] {
  return [
    ...(view.globals.length ? [] : [{ what: "field", scope: "global" } as const]),
    ...(view.apis.length ? [] : [{ what: "server", scope: "app" } as const]),
    ...(view.behaviors.length ? [] : [{ what: "behavior", scope: "app" } as const]),
  ];
}

/** Project tree of a view model (RFC-001 §8.1): app-level declarations, then each station. */
export function buildOutline(view: ViewModel): OutlineItem[] {
  const app: OutlineItem[] = view.app
    ? [{
        key: view.app.node.path,
        label: unquote(view.app.nameSrc),
        detail: `v${unquote(view.app.versionSrc)}`,
        kind: "app",
        path: view.app.node.path,
        span: view.app.span,
        children: [],
      }]
    : [];
  const decl = (what: string) => (d: { name: string; node: NodeRef; span: Span }): OutlineItem => ({
    key: d.node.path,
    label: d.name,
    kind: what,
    path: d.node.path,
    span: d.span,
    children: [],
  });
  return [
    ...app,
    ...group("stations", tr("Screens"), view.stations.map(stationItem)),
    ...group("config", tr("Set on each PC"), view.config.map((f) => fieldItem(f, "config"))),
    ...group("global", tr("App values"), view.globals.map((f) => fieldItem(f, "global")), { what: "field", scope: "global" }),
    ...group("types", tr("Kinds of data"), [...view.enums.map(decl("enum")), ...view.types.map(decl("type"))]),
    ...group(
      "apis",
      tr("Servers"),
      view.apis.map((a) => ({
        ...decl("api")(a),
        children: a.endpoints.map((e) => ({ ...decl("request")(e), label: nameWords(e.name), detail: e.method, hint: `${a.name}.${e.name} ${e.path}` })),
      })),
      { what: "server", scope: "app" },
    ),
    ...group("behaviors", tr("App devices and timers"), view.behaviors.map(behaviorItem), { what: "behavior", scope: "app" }),
    ...group("events", tr("What happens in the app"), view.events.map(eventItem)),
  ];
}

/** Every selectable node of a view, by path. */
export function indexView(view: ViewModel): Map<string, Selection> {
  const map = new Map<string, Selection>();
  if (view.app) map.set(view.app.node.path, { kind: "app", node: view.app.node, span: view.app.span });
  for (const f of view.config) map.set(f.node.path, { kind: "field", field: f, scope: "config" });
  for (const f of view.globals) map.set(f.node.path, { kind: "field", field: f, scope: "global" });
  for (const e of view.enums) map.set(e.node.path, { kind: "decl", node: e.node, span: e.span, name: e.name, what: "enum" });
  for (const t of view.types) map.set(t.node.path, { kind: "decl", node: t.node, span: t.span, name: t.name, what: "type" });
  for (const a of view.apis) {
    map.set(a.node.path, { kind: "decl", node: a.node, span: a.span, name: a.name, what: "api" });
    for (const e of a.endpoints) map.set(e.node.path, { kind: "decl", node: e.node, span: e.span, name: e.name, what: "request" });
  }
  for (const b of view.behaviors) map.set(b.node.path, { kind: "behavior", behavior: b, scope: "app" });
  for (const e of view.events) map.set(e.node.path, { kind: "event", event: e, scope: "app" });
  for (const s of view.stations) {
    map.set(s.node.path, { kind: "station", station: s });
    for (const f of s.locals) map.set(f.node.path, { kind: "field", field: f, scope: s.name });
    for (const b of s.behaviors) map.set(b.node.path, { kind: "behavior", behavior: b, scope: s.name });
    for (const e of s.events) map.set(e.node.path, { kind: "event", event: e, scope: s.name });
    const walk = (ws: readonly WidgetView[]) => {
      for (const w of ws) {
        map.set(w.node.path, { kind: "widget", widget: w, station: s.name });
        walk(w.children);
      }
    };
    walk(s.widgets);
  }
  return map;
}

/**
 * The selectable node for `path`, or for its nearest selectable ancestor (a cursor inside an
 * action selects its event; a cursor in a prop selects its widget).
 */
export function selectionAt(index: ReadonlyMap<string, Selection>, path: string): { path: string; selection: Selection } | undefined {
  let p = path;
  for (;;) {
    const sel = index.get(p);
    if (sel) return { path: p, selection: sel };
    const cut = p.lastIndexOf("/");
    if (cut < 0) return undefined;
    p = p.slice(0, cut);
  }
}

/** Every path from the root to `path` that the tree should expand. */
export function ancestorKeys(items: readonly OutlineItem[], path: string): string[] {
  const out: string[] = [];
  const walk = (list: readonly OutlineItem[], trail: string[]): boolean => {
    for (const it of list) {
      if (it.path === path) {
        out.push(...trail);
        return true;
      }
      if (walk(it.children, [...trail, it.key])) return true;
    }
    return false;
  };
  walk(items, []);
  return out;
}

/** A plain string literal as its text (`"MES Station"` → `MES Station`); anything else as written. */
export function unquote(src: string): string {
  const m = /^"((?:[^"\\{}]|\\.)*)"$/.exec(src.trim());
  return m ? m[1]!.replace(/\\(.)/g, "$1") : src;
}
