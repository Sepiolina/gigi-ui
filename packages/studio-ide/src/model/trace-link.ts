import { listTexts, message, tr } from "../i18n/index.js";
import type { LogRow } from "../preview/session.js";
import type { EventView, FieldView, StationView, ViewModel, WidgetView } from "@gembarq/ir-types/edit";

/**
 * Where a preview trace row points in the source (A-32): the node path to select.
 *
 * A trigger row jumps to the handler that ran for it (`on badge.changed …`), or to the
 * widget, behavior, field or station it names when no handler matches.
 */
export function traceTarget(view: ViewModel, kind: string, detail: string, station: string | null = null): string | null {
  if (kind !== "trigger") return null;
  const stations = orderStations(view.stations, station);

  // app.start, app.error
  let m = /^app\.(\w+)$/.exec(detail);
  if (m) return handler(view.events, `app.${m[1]}`)?.node.path ?? null;

  // station(Login).enter
  m = /^station\((\w+)\)\.(\w+)$/.exec(detail);
  if (m) {
    const st = view.stations.find((s) => s.name === m![1]);
    if (!st) return null;
    return (handler(st.events, `station.${m[2]}`) ?? st).node.path;
  }

  // change global.x / change local.x
  m = /^change (global|local)\.(\w+)$/.exec(detail);
  if (m) {
    const trigger = `change ${m[1]}.${m[2]}`;
    if (m[1] === "global") {
      const ev = handler(view.events, trigger) ?? firstHandler(stations, trigger);
      return (ev ?? field(view.globals, m[2]!))?.node.path ?? null;
    }
    for (const st of stations) {
      const hit = handler(st.events, trigger) ?? field(st.locals, m[2]!);
      if (hit) return hit.node.path;
    }
    return null;
  }

  // app:keys.hotkey (an app behavior)
  m = /^app:(\w+)\.(\w+)$/.exec(detail);
  if (m) {
    const trigger = `${m[1]}.${m[2]}`;
    const ev = handler(view.events, trigger) ?? firstHandler(stations, trigger);
    return (ev ?? view.behaviors.find((b) => b.name === m![1]))?.node.path ?? null;
  }

  // badge.changed, sign_in.completed, Button#3.click
  m = /^([\w]+)(?:#\d+)?\.(\w+)$/.exec(detail);
  if (m) {
    const trigger = `${m[1]}.${m[2]}`;
    for (const st of stations) {
      const ev = handler(st.events, trigger);
      if (ev) return ev.node.path;
    }
    for (const st of stations) {
      const w = widget(st.widgets, m[1]!);
      if (w) return w.node.path;
      const b = st.behaviors.find((x) => x.name === m![1]);
      if (b) return b.node.path;
    }
  }
  return null;
}

function orderStations(all: readonly StationView[], first: string | null): StationView[] {
  const hit = all.find((s) => s.name === first);
  return hit ? [hit, ...all.filter((s) => s !== hit)] : [...all];
}

/** First event whose trigger is `trigger`, with or without binders (`badge.changed(v)`). */
function handler(events: readonly EventView[], trigger: string): EventView | undefined {
  return events.find((e) => {
    const src = e.triggerSrc.trim();
    if (!src.startsWith(trigger)) return false;
    const next = src.charAt(trigger.length);
    return next === "" || next === "(" || next === " ";
  });
}

function firstHandler(stations: readonly StationView[], trigger: string): EventView | undefined {
  for (const st of stations) {
    const ev = handler(st.events, trigger);
    if (ev) return ev;
  }
  return undefined;
}

function field(fields: readonly FieldView[], name: string): FieldView | undefined {
  return fields.find((f) => f.name === name);
}

function widget(ws: readonly WidgetView[], id: string): WidgetView | null {
  for (const w of ws) {
    if (w.id === id) return w;
    const found = widget(w.children, id);
    if (found) return found;
  }
  return null;
}

/**
 * Where a log line points in the source (A-40): the event that wrote it, else the API endpoint it
 * called, else its screen. `fields` are the line's fields (`event`, `screen`, `api`, `endpoint`).
 */
export function logTarget(view: ViewModel, fields: Readonly<Record<string, unknown>>): string | null {
  const text = (k: string): string | null => (typeof fields[k] === "string" && fields[k] !== "" ? (fields[k] as string) : null);
  const screen = text("screen");
  const st = screen ? view.stations.find((s) => s.name === screen) : undefined;
  const event = text("event");
  if (event) {
    const scopes: (readonly EventView[])[] = [...(st ? [st.events] : []), view.events, ...view.stations.filter((s) => s !== st).map((s) => s.events)];
    // A skipped event says which row it is; several may share a trigger.
    const row = typeof fields["row"] === "number" ? fields["row"] - 1 : -1;
    for (const events of scopes) {
      const own = events[row];
      if (own && (own.label === event || handler([own], eventTrigger(event, screen)))) return own.node.path;
    }
    for (const events of scopes) {
      const ev = events.find((e) => e.label === event) ?? handler(events, eventTrigger(event, screen));
      if (ev) return ev.node.path;
    }
  }
  const api = text("api");
  if (api) {
    const a = view.apis.find((x) => x.name === api);
    const hit = a?.endpoints.find((e) => e.name === text("endpoint")) ?? a;
    if (hit) return hit.node.path;
  }
  return st?.node.path ?? null;
}

/** A log line as the Timeline shows it: a skipped event says which condition stopped it (A-48). */
export function logText(view: ViewModel | null, line: { readonly category: LogRow["category"]; readonly msg: string; readonly fields: Readonly<Record<string, unknown>> }): string {
  // What the app itself writes to the log stays as it is (A-69).
  const msg = line.category === "app" ? line.msg : message(line.msg);
  const why = view && skipReason(view, line.fields);
  return why ? tr("{1}. Not true: “{2}”", msg, why) : msg;
}

/** How an alert was closed, which the runtime writes after "Alert closed: ". */
listTexts(["Alert closed: its event stopped", "Alert closed: “{1}” was pressed", "Alert closed: a code opened it", "Alert closed: the operator closed it"]);

/**
 * Why an event was skipped, in the words of the Event Sheet (A-48): `the line id is set` for a
 * line whose `row` and `condition` (from 1) name an event's condition. `null` when the sheet has
 * changed since and that place is another event.
 */
export function skipReason(view: ViewModel, fields: Readonly<Record<string, unknown>>): string | null {
  const { event, screen, row, condition } = fields;
  if (typeof event !== "string" || typeof row !== "number" || typeof condition !== "number") return null;
  const st = view.stations.find((s) => s.name === screen);
  const trigger = eventTrigger(event, typeof screen === "string" ? screen : null);
  for (const events of [st?.events ?? [], view.events]) {
    const ev = events[row - 1];
    if (ev && (ev.label === event || handler([ev], trigger))) return ev.guardWords?.[condition - 1] ?? null;
  }
  return null;
}

/** The trigger an event name stands for (`runtime-core` `handlerEventName`): `Login.enter` → `station.enter`. */
function eventTrigger(name: string, screen: string | null): string {
  const change = /^change of (.+)$/.exec(name);
  if (change) return `change ${change[1]}`;
  if (screen && name.startsWith(`${screen}.`)) return `station.${name.slice(screen.length + 1)}`;
  return name;
}
