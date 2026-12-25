/**
 * Switches of the made-up servers (A-74): what a request does for now, whatever its cases say. They
 * are for trying things out, so they are never written to a file and no test sees them. Pure.
 */
import type { IrApp } from "@gembarq/ir-types";
import { texts } from "../i18n/index.js";
import { isStream, readyCases, targetsOf, type Rule, type Target } from "./made-up-server.js";

export type Mood = "works" | "empty" | "no" | "slow" | "off";

/** What a request is switched to; without one it answers as usual. */
export interface Switch {
  readonly mood: Exclude<Mood, "works">;
  /** Why it says no; a problem in the server when not given. */
  readonly status?: number;
}

/** By `Api.request`. */
export type Switches = Readonly<Record<string, Switch>>;

export const MOOD_WORDS: Readonly<Record<Mood, { readonly label: string; readonly help: string }>> = texts("all", {
  works: { label: "Works", help: "It answers as usual" },
  empty: { label: "Nothing there", help: "An empty list comes back" },
  no: { label: "Says no", help: "The server does not do it" },
  slow: { label: "Too slow", help: "The app waits until it gives up" },
  off: { label: "Off", help: "No connection to the server" },
});

const CASE_OF = { empty: "empty", slow: "timeout", off: "network" } as const;

/** What a request can be switched to. */
export function moodsOf(ir: IrApp, t: Target): readonly Mood[] {
  if (isStream(t)) return ["works", "off"];
  return ["works", ...(readyCases(ir, t).some((c) => c.id === "empty") ? (["empty"] as const) : []), "no", "slow", "off"];
}

export interface Reason {
  readonly status: number;
  /** "Not found", without the number. */
  readonly label: string;
}

/** Why this request can say no, the most common first. */
export function reasonsOf(ir: IrApp, t: Target): readonly Reason[] {
  const all = readyCases(ir, t).filter((c) => /^\d+$/.test(c.id)).map((c) => ({ status: Number(c.id), label: c.label.replace(/^\d+\s*/, "") }));
  return [...all.filter((r) => r.status === 500), ...all.filter((r) => r.status !== 500)];
}

/** The answer a switch gives; `undefined` when this request cannot give it. */
export function switchRule(ir: IrApp, t: Target, s: Switch): Rule | undefined {
  const id = s.mood === "no" ? String(s.status ?? 500) : CASE_OF[s.mood];
  return moodsOf(ir, t).includes(s.mood) ? readyCases(ir, t).find((c) => c.id === id)?.rule : undefined;
}

/** What the running app gets for these switches; those of requests that are gone fall out. */
export function switchRules(ir: IrApp, switches: Switches): Readonly<Record<string, Rule>> {
  const out: Record<string, Rule> = {};
  for (const t of ir.apis.flatMap(targetsOf)) {
    const s = switches[t.key];
    const rule = s && switchRule(ir, t, s);
    if (rule) out[t.key] = rule;
  }
  return out;
}

/** The switches with one request set, or put back with `null`. */
export function withSwitch(switches: Switches, key: string, to: Switch | null): Switches {
  const { [key]: _, ...rest } = switches;
  return to ? { ...rest, [key]: to } : rest;
}

const targetsIn = (ir: IrApp, api: string): readonly Target[] => ir.apis.filter((a) => a.name === api).flatMap(targetsOf);

/** Every request of a server set at once. One that cannot do it stays as it is. */
export function withServerSwitch(ir: IrApp, switches: Switches, api: string, to: Switch | null): Switches {
  return targetsIn(ir, api).reduce((all, t) => (to && !switchRule(ir, t, to) ? all : withSwitch(all, t.key, to)), switches);
}

/** What all requests of a server are switched to; `null` when they are as usual, `"mixed"` when they differ. */
export function serverSwitch(ir: IrApp, switches: Switches, api: string): Switch | null | "mixed" {
  const all = targetsIn(ir, api);
  const said = new Set(all.map((t) => JSON.stringify(switches[t.key] ?? null)));
  return said.size > 1 ? "mixed" : all[0] ? (switches[all[0].key] ?? null) : null;
}

/** How many requests do not answer as usual. */
export const switchedCount = (ir: IrApp, switches: Switches): number => Object.keys(switchRules(ir, switches)).length;
