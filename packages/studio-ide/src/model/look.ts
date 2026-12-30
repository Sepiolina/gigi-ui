/**
 * Icon and colour of each kind of trigger, action and condition (A-47), so a row in the Event
 * Sheet and the same thing in a picker look alike. The colour families: screens blue, presses
 * violet, devices teal, time amber, values orange, messages green, sounds pink, servers indigo.
 */
import type { EventView, StationView, StmtView, ViewModel } from "@gembarq/ir-types/edit";
import { alertCall } from "./alerts.js";
import { eachWidget } from "./catalog.js";
import type { IconName } from "../ui/icons.js";

export type Tone = "screen" | "press" | "device" | "time" | "value" | "message" | "sound" | "server" | "flow" | "check" | "log";

export interface Look {
  readonly icon: IconName;
  readonly tone: Tone;
}

const look = (icon: IconName, tone: Tone): Look => ({ icon, tone });

/** What starts an event: a press, a scan, time passing, … */
export function triggerLook(src: string, view: ViewModel, station: StationView | null): Look {
  const s = src.trim();
  if (s.startsWith("change ")) return look("pencil", "value");
  if (s === "station.enter" || s === "station.exit") return look("door", "screen");
  if (s === "app.start") return look("app", "screen");
  if (s.startsWith("app.error")) return look("warning", "message");
  const [target, trig = ""] = s.replace(/\(.*$/, "").split(".");
  const kind = [...(station?.behaviors ?? []), ...view.behaviors].find((b) => b.name === target)?.kind;
  if (kind === "Timer") return look("clock", "time");
  if (trig === "scan") return look("scan", "device");
  if (trig === "hotkey") return look("keyboard", "press");
  if (kind === "HttpStream") return look("server", "server");
  if (kind === "Folder" || kind === "FileWatcher") return look("folder", "device");
  if (kind) return look("behavior", "device");
  if (trig === "locked" || trig === "unlocked") return look("lock", "press");
  if (trig === "shown" || trig === "closed") return look("popup", "press");
  const widget = station ? eachWidget(station.widgets).find((w) => w.id === target)?.kind : undefined;
  if (widget === "FileDropZone") return look("download", "device");
  if (widget === "FileList" || widget === "FileField") return look("folder", "press");
  return trig === "click" ? look("press", "press") : widget ? look("field", "press") : look("events", "flow");
}

/** What an action does, from its source. */
export function actionLook(src: string): Look {
  const s = src.trim().replace(/^(?:let\s+_\w*\s*=\s*)?await\s+/, "");
  if (/^set\b|^[\w.]+\s*[+-]=/.test(s)) return look("pencil", "value");
  if (/^reset\b/.test(s)) return look("restart", "value");
  if (/^goto\b/.test(s)) return look("goto", "screen");
  if (/^toast\./.test(s)) return look("message", "message");
  if (/^audio\./.test(s)) return look("sound", "sound");
  if (/^log\./.test(s)) return look("log", "log");
  if (/^\w+\.(info|ok|warn|fail)\(/.test(s)) return look("message", "message");
  if (/^\w+\.(lock|unlock)\(\)$/.test(s)) return look("lock", "value");
  if (/^\w+\.focus\(\)$/.test(s)) return look("field", "press");
  if (/^(?:[\w…]+|@pick:[^\s.]+)\.(?:show|toggle)\(\)$/.test(s)) return look("eye", "press");
  if (/^(?:[\w…]+|@pick:[^\s.]+)\.hide\(\)$/.test(s)) return look("eye-off", "press");
  if (/^\w+\.(open|close)\(\)$/.test(s) && !/\bawait\b/.test(src)) return look("popup", "message");
  if (/^wait\b/.test(s)) return look("clock", "time");
  if (s === "stop") return look("stop", "flow");
  const popup = alertCall(src)?.action;
  if (popup) return popup === "hold" || popup === "unlock" ? look("lock", "message") : look("popup", "message");
  if (/\bawait\s+[a-z_]\w*\.find\(/.test(src)) return look("disk", "device");
  if (/^let\b/.test(s)) return look("type", "value");
  // Servers start with a capital: `Mes.add(…)` is not a record saved on the PC.
  if (/^(?:match\s+await\s+)?[a-z_]\w*\.(add|export|save|save_text|add_line)\(/.test(s)) return look("disk", "device");
  if (/^(?:match\s+await\s+)?[a-z_]\w*\.(?:refresh|choose|use_default|read|read_text|check|make_folder)\(/.test(s)) return look("folder", "device");
  if (/^match\s+await\s+[a-z_]\w*\./.test(s)) return look("behavior", "device");
  if (/^match\s+await/.test(s)) return look("server", "server");
  return look("behavior", "device");
}

/** Whether an event has the text (its words, its code or its actions), for the find box. */
export function eventMatches(ev: EventView, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const parts: string[] = [ev.triggerSrc, ev.triggerWords ?? "", ev.guardSrc ?? "", ...(ev.guardWords ?? []), ev.label ?? "", ev.doc ?? ""];
  const walk = (body: readonly StmtView[]): void => {
    for (const s of body) {
      parts.push(s.src ?? "", s.head ?? "");
      for (const b of [...(s.branches ?? []), ...(s.arms ?? [])]) {
        parts.push(b.condSrc ?? "", ...(b.condWords ?? []));
        walk(b.body);
      }
      walk(s.body ?? []);
    }
  };
  walk(ev.body);
  const text = parts.join("\n").toLowerCase();
  return q.split(/\s+/).every((w) => text.includes(w));
}

/** How many actions an event holds, sub-events included (shown while it is folded). */
export function countActions(body: readonly StmtView[]): number {
  return body.reduce((n, s) => n + (s.src ? 1 : 0) + [...(s.branches ?? []), ...(s.arms ?? [])].reduce((k, b) => k + countActions(b.body), 0) + countActions(s.body ?? []), 0);
}
