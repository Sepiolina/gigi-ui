/**
 * Pure helpers of the engine: which handler a trigger event reaches, the event in words for the
 * trace and the log, and widget lookups in a station layout.
 */

import type { IrApp, IrHandler, IrPlace, IrStation, IrTrigger, IrWidget } from "@gembarq/ir-types";
import type { ScopeRuntime, TriggerEvent } from "./engine-state.js";
import type { RuntimeValue } from "./value.js";

export function isPromise<T>(val: T | Promise<T>): val is Promise<T> {
  return typeof val === "object" && val !== null && typeof (val as Promise<T>).then === "function";
}

export function placeKey(place: IrPlace, epoch: number): string {
  const prefix = place.scope === "global" ? `g:${place.slot}` : `l:${epoch}:${place.slot}`;
  return place.fields.length > 0 ? `${prefix}.${place.fields.join(".")}` : prefix;
}

export function findWidget(
  widgets: readonly IrWidget[],
  pred: (w: IrWidget) => boolean,
): IrWidget | null {
  for (const w of widgets) {
    if (pred(w)) return w;
    const found = findWidget(w.children, pred);
    if (found) return found;
  }
  return null;
}

/** Root-to-widget path of the widget with station-local `id`, or `null`. */
export function findWidgetPath(widgets: readonly IrWidget[], id: number): IrWidget[] | null {
  for (const w of widgets) {
    if (w.id === id) return [w];
    const rest = findWidgetPath(w.children, id);
    if (rest) return [w, ...rest];
  }
  return null;
}

export function findWidgetIdByName(widgets: readonly IrWidget[], name: string): number | null {
  for (const w of widgets) {
    if (w.name === name) return w.id;
    const found = findWidgetIdByName(w.children, name);
    if (found !== null) return found;
  }
  return null;
}

export function matchesTrigger(trigger: IrTrigger, ev: TriggerEvent, scope: ScopeRuntime): boolean {
  switch (ev.kind) {
    case "app_lifecycle":
      return trigger.kind === "app_lifecycle" && trigger.event === ev.event;
    case "station_lifecycle":
      return (
        scope.kind === "station" &&
        scope.stationId === ev.stationId &&
        scope.epoch === ev.epoch &&
        trigger.kind === "station_lifecycle" &&
        trigger.event === ev.event
      );
    case "change":
      if (trigger.kind !== "change") return false;
      if (trigger.place.scope !== ev.place.scope) return false;
      if (trigger.place.slot !== ev.place.slot) return false;
      if (trigger.place.scope === "local" && scope.epoch !== ev.epoch) return false;
      if (trigger.place.fields.length !== ev.place.fields.length) return false;
      for (let i = 0; i < trigger.place.fields.length; i++) {
        if (trigger.place.fields[i] !== ev.place.fields[i]) return false;
      }
      return true;
    case "app_behavior":
      return (
        trigger.kind === "app_behavior" &&
        trigger.behavior === ev.behavior &&
        trigger.event === ev.event
      );
    case "station_behavior":
      return (
        scope.kind === "station" &&
        scope.stationId === ev.stationId &&
        scope.epoch === ev.epoch &&
        trigger.kind === "station_behavior" &&
        trigger.behavior === ev.behavior &&
        trigger.event === ev.event
      );
    case "widget":
      return (
        scope.kind === "station" &&
        scope.stationId === ev.stationId &&
        scope.epoch === ev.epoch &&
        trigger.kind === "widget" &&
        trigger.widget === ev.widget &&
        trigger.event === ev.event
      );
  }
}

export function extractBinders(ev: TriggerEvent): readonly RuntimeValue[] {
  if (ev.kind === "change") {
    return [ev.oldValue, ev.newValue];
  }
  return ev.binders;
}

/** An event handler in words for log entries: `sign_in.click`, `Login.enter`, `app.start`. */
export function handlerEventName(h: IrHandler, ir: IrApp, station: IrStation | null): string {
  if (h.label) return h.label;
  const t = h.trigger;
  switch (t.kind) {
    case "app_lifecycle":
      return `app.${t.event}`;
    case "station_lifecycle":
      return `${station?.name ?? "screen"}.${t.event}`;
    case "change":
      return t.place.scope === "global"
        ? `change of global.${ir.globals[t.place.slot]?.name ?? t.place.slot}`
        : `change of local.${station?.locals[t.place.slot]?.name ?? t.place.slot}`;
    case "app_behavior":
      return `${ir.app_scope.behaviors[t.behavior]?.name ?? `#${t.behavior}`}.${t.event}`;
    case "station_behavior":
      return `${station?.behaviors[t.behavior]?.name ?? `#${t.behavior}`}.${t.event}`;
    case "widget": {
      const w = station ? findWidget(station.layout, (x) => x.id === t.widget) : null;
      return `${w ? (w.name ?? `${w.kind}#${w.id}`) : `widget#${t.widget}`}.${t.event}`;
    }
  }
}

export function describeTriggerEvent(ev: TriggerEvent, ir: IrApp, station: IrStation | null): string {
  switch (ev.kind) {
    case "app_lifecycle":
      return `app.${ev.event}`;
    case "station_lifecycle":
      return `station(${ir.stations[ev.stationId]?.name ?? ev.stationId}).${ev.event}`;
    case "change": {
      const target =
        ev.place.scope === "global"
          ? `global.${ir.globals[ev.place.slot]?.name ?? ev.place.slot}`
          : `local.${station?.locals[ev.place.slot]?.name ?? ev.place.slot}`;
      return `change ${target}`;
    }
    case "app_behavior": {
      const b = ir.app_scope.behaviors[ev.behavior]?.name ?? `#${ev.behavior}`;
      return `app:${b}.${ev.event}`;
    }
    case "station_behavior": {
      const b = ir.stations[ev.stationId]?.behaviors[ev.behavior]?.name ?? `#${ev.behavior}`;
      return `${b}.${ev.event}`;
    }
    case "widget": {
      const layout = ir.stations[ev.stationId]?.layout;
      const w = layout ? findWidget(layout, (x) => x.id === ev.widget) : null;
      const label = w ? (w.name ?? `${w.kind}#${w.id}`) : `widget#${ev.widget}`;
      return `${label}.${ev.event}`;
    }
  }
}
