import { tr } from "../i18n/index.js";
import type { NodeRef, Span, ViewModel, WidgetView } from "@gembarq/ir-types/edit";
import { widgetParent } from "../model/canvas.js";
import { widgetInfo } from "../model/catalog.js";
import { searchOf } from "../model/languages.js";
import { addLabel, type AddTarget, type OutlineItem, type Selection } from "../model/outline.js";
import { eventOf, MAIN_TRIGGER } from "../model/starters.js";
import type { ConnectTarget } from "./connect-target.js";
import type { MenuEntry } from "./context-menu.js";

/** What the outline's menu can ask Studio for (A-67). */
export interface OutlineActions {
  readonly readOnly: boolean;
  /** Shows the screen on the canvas. */
  showScreen(station: string, path: string): void;
  /** Shows the event in the Event Sheet. */
  showEvent(path: string): void;
  /** Shows what happens when a piece is used, adding the event first if there is none. */
  openPieceEvent(w: WidgetView, station: string): void;
  /** Opens the translations, showing the texts with `find` in them (A-68). */
  translate(find: string): void;
  copyPiece(w: WidgetView, station: string): void;
  add(t: AddTarget): void;
  addScreen(): void;
  connect(t: ConnectTarget): void;
  /** Selects it and puts the cursor into its name. */
  rename(path: string): void;
  move(node: NodeRef, newParent: NodeRef, index: number): void;
  showCode(span: Span): void;
  /** `what` names it in the message that offers to bring it back. */
  remove(node: NodeRef, what: string): void;
}

const EVENTS_OF = (scope: string): string => (scope === "app" ? "events" : `station:${scope}/events`);

/** The rows of the menu for a row of the outline. `sel` is what the row stands for; headings have none. */
export function outlineMenu(item: OutlineItem, sel: Selection | undefined, view: ViewModel, act: OutlineActions): MenuEntry[] {
  const off = act.readOnly;
  const add = (t: AddTarget): MenuEntry => ({ label: `${addLabel(t, true)}…`, icon: "plus", disabled: off, run: () => act.add(t) });
  if (!sel) return [item.key === "group:stations" && { label: tr("Add a screen…"), icon: "plus", disabled: off, run: act.addScreen }, item.add && add(item.add)];

  const path = item.path ?? "";
  const code = (span: Span): MenuEntry => ({ label: tr("Show in the code"), icon: "code", run: () => act.showCode(span) });
  const rename: MenuEntry = { label: tr("Rename…"), icon: "pencil", disabled: off, run: () => act.rename(path) };
  const remove = (label: string, node: NodeRef, what: string, disabled = false): MenuEntry => ({ label, icon: "trash", danger: true, disabled: off || disabled, run: () => act.remove(node, what) });
  const moves = (node: NodeRef, parent: NodeRef, index: number, count: number): MenuEntry[] => [
    { label: tr("Move up"), icon: "arrow-up", disabled: off || index <= 0, run: () => act.move(node, parent, index - 1) },
    { label: tr("Move down"), icon: "arrow-down", disabled: off || index >= count - 1, run: () => act.move(node, parent, index + 1) },
  ];

  switch (sel.kind) {
    case "app":
      return [{ label: tr("Languages…"), icon: "language", run: () => act.translate("") }, "line", code(sel.span)];
    case "station": {
      const s = sel.station;
      return [
        { label: tr("Show the screen"), icon: "layout", run: () => act.showScreen(s.name, path) },
        add({ what: "field", scope: s.name }),
        add({ what: "behavior", scope: s.name }),
        "line",
        rename,
        code(s.span),
        "line",
        remove(tr("Delete screen"), s.node, tr("the screen {1}", s.name), view.stations.length < 2),
      ];
    }
    case "widget": {
      const w = sel.widget;
      const station = view.stations.find((s) => s.name === sel.station);
      const at = station ? widgetParent(station, path) : null;
      const main = MAIN_TRIGGER[w.kind];
      const text = searchOf(w);
      return [
        main && { label: main.label, icon: "events", disabled: off && !(station && eventOf(station, w)), run: () => act.openPieceEvent(w, sel.station) },
        "line",
        { label: tr("Make a copy"), icon: "copy", disabled: off, run: () => act.copyPiece(w, sel.station) },
        text !== null && { label: tr("Translate…"), icon: "language", run: () => act.translate(text) },
        ...(at && station ? moves(w.node, at.parent?.node ?? station.layout ?? station.node, at.index, (at.parent?.children ?? station.widgets).length) : []),
        "line",
        w.id ? rename : null,
        code(w.span),
        "line",
        remove(tr("Remove it"), w.node, tr("the {1}", widgetInfo(w.kind).label.toLowerCase())),
      ];
    }
    case "event": {
      const list = sel.scope === "app" ? view.events : (view.stations.find((s) => s.name === sel.scope)?.events ?? []);
      const parent = { path: EVENTS_OF(sel.scope), version: sel.event.node.version };
      return [
        { label: tr("Open in the Event Sheet"), icon: "events", run: () => act.showEvent(path) },
        "line",
        ...moves(sel.event.node, parent, list.findIndex((e) => e.node.path === path), list.length),
        code(sel.event.span),
        "line",
        remove(tr("Delete event"), sel.event.node, tr("the event")),
      ];
    }
    case "behavior":
      return [rename, code(sel.behavior.span), "line", remove(tr("Delete"), sel.behavior.node, sel.behavior.name)];
    case "field":
      return [rename, code(sel.field.span), "line", remove(tr("Delete"), sel.field.node, sel.field.name)];
    case "decl": {
      const api = view.apis.find((a) => a.node.path === path || a.endpoints.some((e) => e.node.path === path));
      const server: MenuEntry[] =
        api && sel.what === "api"
          ? [
              { label: tr("Add a request…"), icon: "plus", disabled: off, run: () => act.connect({ kind: "request", api: api.name }) },
              { label: tr("Change server…"), icon: "server", disabled: off, run: () => act.connect({ kind: "settings", api: api.name }) },
            ]
          : api
            ? [{ label: tr("Change request…"), icon: "sliders", disabled: off, run: () => act.connect({ kind: "request", api: api.name, endpoint: sel.name }) }]
            : [];
      return [...server, "line", rename, code(sel.span), "line", remove(tr("Delete"), sel.node, sel.name)];
    }
  }
}
