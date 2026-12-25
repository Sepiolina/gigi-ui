/**
 * Pre-publish checklist (A-33): no errors, the version moved on since the last publish, every
 * API endpoint has a mock answer, the app's tests pass (A-66), and a summary of what changed since the last publish. Only
 * errors block Publish; the rest are warnings an author may knowingly accept.
 */
import { listTexts, tr } from "../i18n/index.js";
import type { ViewModel, WidgetView } from "@gembarq/ir-types/edit";
import { unquote } from "./outline.js";

/** `wait`: still being looked at. */
export type CheckState = "ok" | "warn" | "fail" | "wait";

/** What the tests of the app say (A-66). */
export interface TestCheck {
  readonly total: number;
  /** Names of those that failed. */
  readonly failed: readonly string[];
  /** Why they could not run. */
  readonly error?: string;
}

export interface CheckItem {
  readonly id: "errors" | "version" | "tests" | "mocks" | "docs" | "assets" | "languages";
  readonly state: CheckState;
  readonly label: string;
  readonly detail?: string;
}

/** Names of what the app holds, compared between publishes. */
export interface Inventory {
  readonly stations: readonly string[];
  /** `Station: Kind #id` (named widgets) or `Station: Kind` (one entry per unnamed widget). */
  readonly widgets: readonly string[];
  /** `Station: on trigger` or `App: on trigger`. */
  readonly events: readonly string[];
  /** `global.x`, `config.y`, `Station: local.z`. */
  readonly fields: readonly string[];
  /** `Api.endpoint`. */
  readonly endpoints: readonly string[];
}

/** What {@link recordPublish} keeps per package name. */
export interface PublishRecord {
  readonly name: string;
  readonly version: string;
  readonly sequence: number;
  readonly at: number;
  readonly inventory: Inventory;
}

export const INVENTORY_KINDS = [
  ["stations", "Station", "Stations"],
  ["widgets", "Widget", "Widgets"],
  ["events", "Event", "Events"],
  ["fields", "Field", "Fields"],
  ["endpoints", "API endpoint", "API endpoints"],
] as const;
listTexts(INVENTORY_KINDS.flatMap(([, one, many]) => [one, many]));

export function inventoryOf(view: ViewModel): Inventory {
  const widgets: string[] = [];
  const walk = (station: string, list: readonly WidgetView[]): void => {
    for (const w of list) {
      widgets.push(`${station}: ${w.kind}${w.id ? ` #${w.id}` : ""}`);
      walk(station, w.children);
    }
  };
  for (const st of view.stations) walk(st.name, st.widgets);
  return {
    stations: view.stations.map((s) => s.name),
    widgets,
    events: [
      ...view.events.map((e) => `App: on ${e.triggerSrc}`),
      ...view.stations.flatMap((s) => s.events.map((e) => `${s.name}: on ${e.triggerSrc}`)),
    ],
    fields: [
      ...view.globals.map((f) => `global.${f.name}`),
      ...view.config.map((f) => `config.${f.name}`),
      ...view.stations.flatMap((s) => s.locals.map((f) => `${s.name}: local.${f.name}`)),
    ],
    endpoints: endpointsOf(view),
  };
}

export function endpointsOf(view: ViewModel): string[] {
  return view.apis.flatMap((a) => a.endpoints.map((e) => `${a.name}.${e.name}`));
}

/** Multiset difference: entries of `a` not matched one-for-one in `b`. */
function minus(a: readonly string[], b: readonly string[]): string[] {
  const left = new Map<string, number>();
  for (const x of b) left.set(x, (left.get(x) ?? 0) + 1);
  const out: string[] = [];
  for (const x of a) {
    const n = left.get(x) ?? 0;
    if (n > 0) left.set(x, n - 1);
    else out.push(x);
  }
  return out;
}

export interface ChangeGroup {
  readonly kind: (typeof INVENTORY_KINDS)[number][0];
  readonly title: string;
  readonly added: readonly string[];
  readonly removed: readonly string[];
}

/** Added and removed names per kind; kinds without changes are left out. */
export function changesSince(prev: Inventory, next: Inventory): ChangeGroup[] {
  const out: ChangeGroup[] = [];
  for (const [kind, , title] of INVENTORY_KINDS) {
    const added = minus(next[kind], prev[kind]);
    const removed = minus(prev[kind], next[kind]);
    if (added.length || removed.length) out.push({ kind, title: tr(title), added, removed });
  }
  return out;
}

/** Endpoints with no mock answer in any scenario (`Api.endpoint`, `Api.*` or `*` keys). */
export function unmockedEndpoints(endpoints: readonly string[], mocksText: string | null): string[] | null {
  if (mocksText === null) return null;
  let keys: Set<string>;
  try {
    const json = JSON.parse(mocksText) as { scenarios?: Record<string, Record<string, unknown>> };
    keys = new Set(Object.values(json.scenarios ?? {}).flatMap((s) => Object.keys(s ?? {})));
  } catch {
    return null;
  }
  return endpoints.filter((e) => !keys.has(e) && !keys.has("*") && !keys.has(`${e.split(".")[0]}.*`));
}

/** `1.2.3` → `1.2.4`; `null` when the version is not `x.y.z`. */
export function nextPatch(version: string): string | null {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  return m ? `${m[1]}.${m[2]}.${Number(m[3]) + 1}` : null;
}

/** -1, 0 or 1 comparing dotted numeric versions (non-numeric parts compare as text). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/);
  const pb = b.split(/[.-]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? "0";
    const y = pb[i] ?? "0";
    const nx = Number(x);
    const ny = Number(y);
    const c = Number.isFinite(nx) && Number.isFinite(ny) ? Math.sign(nx - ny) : x.localeCompare(y);
    if (c !== 0) return c;
  }
  return 0;
}

export function appVersion(view: ViewModel): string {
  return view.app ? unquote(view.app.versionSrc) : "";
}

export interface CheckInput {
  readonly errors: number;
  readonly version: string;
  readonly last: PublishRecord | null;
  readonly endpoints: readonly string[];
  /** Text of `<app>.mocks.json`, or `null` if there is none. */
  readonly mocks: string | null;
  /** What its tests say; `null` when it has none, `"running"` until they are done (A-66). */
  readonly tests?: TestCheck | "running" | null | undefined;
  /** The app and screens with no description (A-35); see {@link undescribed}. */
  readonly undescribed?: readonly string[];
  /** Languages the app is translated into, and how many texts each still lacks (A-68). */
  readonly languages?: readonly { readonly name: string; readonly open: number }[];
  /**
   * PDFs and pictures the screens name that will not be in the package, and how many they name
   * (A-56). Left out when they name none.
   */
  readonly assets?: { readonly used: number; readonly missing: readonly string[]; readonly saved: boolean } | undefined;
}

/** The app and the screens that have no `///` description (A-35). */
export function undescribed(view: ViewModel): string[] {
  return [...(view.app && !view.app.doc?.trim() ? [tr("the app")] : []), ...view.stations.filter((s) => !s.doc?.trim()).map((s) => s.name)];
}

function testItem(t: TestCheck | "running" | null): CheckItem {
  if (t === "running") return { id: "tests", state: "wait", label: tr("Running the tests…") };
  if (t === null) return { id: "tests", state: "warn", label: tr("No tests yet"), detail: tr("Record one in Preview, under Tests. It then shows here whether the app still works.") };
  if (t.error) return { id: "tests", state: "warn", label: tr("The tests could not run"), detail: t.error };
  const n = t.failed.length;
  if (n > 0) return { id: "tests", state: "warn", label: t.total === 1 ? tr("The test failed") : tr("{1} of {2} tests failed", n, t.total), detail: tr("{1}. See why in Preview, under Tests.", t.failed.join(", ")) };
  return { id: "tests", state: "ok", label: t.total === 1 ? tr("The test passed") : tr("All {1} tests passed", t.total) };
}

export function publishChecks(c: CheckInput): CheckItem[] {
  const items: CheckItem[] = [];
  items.push(
    c.errors === 0
      ? { id: "errors", state: "ok", label: tr("No errors") }
      : { id: "errors", state: "fail", label: c.errors === 1 ? tr("1 error to fix") : tr("{1} errors to fix", c.errors), detail: tr("Publish is off until Problems shows no errors.") },
  );

  if (!c.last) {
    items.push({ id: "version", state: "ok", label: tr("Version {1}", c.version), detail: tr("First publish of this package from here.") });
  } else {
    const cmp = compareVersions(c.version, c.last.version);
    items.push(
      cmp > 0
        ? { id: "version", state: "ok", label: tr("Version {1}", c.version), detail: tr("Last published: {1}.", c.last.version) }
        : {
            id: "version",
            state: "warn",
            label: cmp === 0 ? tr("Version is still {1}", c.version) : tr("Version {1} is lower than {2}", c.version, c.last.version),
            detail: tr("Stations take the higher sequence number either way, but operators and logs see the version."),
          },
    );
  }

  // Tests of an app that does not compile say nothing new.
  if (c.tests !== undefined && c.errors === 0) items.push(testItem(c.tests));

  if (c.endpoints.length === 0) {
    items.push({ id: "mocks", state: "ok", label: tr("No API endpoints to mock") });
  } else {
    const missing = unmockedEndpoints(c.endpoints, c.mocks);
    if (missing === null) {
      items.push({ id: "mocks", state: "warn", label: tr("No mock answers"), detail: c.endpoints.length === 1 ? tr("Add scenarios in Preview so the endpoint can be tried without the real server.") : tr("Add scenarios in Preview so all {1} endpoints can be tried without the real server.", c.endpoints.length) });
    } else if (missing.length > 0) {
      items.push({ id: "mocks", state: "warn", label: missing.length === 1 ? tr("1 endpoint has no mock") : tr("{1} endpoints have no mock", missing.length), detail: missing.join(", ") });
    } else {
      items.push({ id: "mocks", state: "ok", label: tr("Every API endpoint has a mock ({1})", c.endpoints.length) });
    }
  }

  if (c.languages?.length) {
    const behind = c.languages.filter((l) => l.open > 0);
    items.push(
      behind.length === 0
        ? { id: "languages", state: "ok", label: tr("Every text is translated into {1}", c.languages.map((l) => l.name).join(", ")) }
        : { id: "languages", state: "warn", label: tr("Not translated yet: {1}", behind.map((l) => (l.open === 1 ? tr("1 text in {1}", l.name) : tr("{1} texts in {2}", l.open, l.name))).join(", ")), detail: tr("Operators see these as they are written in the app. File › Languages lists them.") },
    );
  }

  if (c.assets) {
    const { used, missing, saved } = c.assets;
    if (!saved) {
      items.push({ id: "assets", state: "warn", label: tr("PDFs and pictures would be left out"), detail: tr("Save the app first. Its files are packed from the assets folder next to it.") });
    } else if (missing.length > 0) {
      items.push({ id: "assets", state: "warn", label: missing.length === 1 ? tr("1 missing file") : tr("{1} missing files", missing.length), detail: missing.length === 1 ? tr("{1}. Put it in the assets folder, or choose another file.", missing[0]!) : tr("{1}. Put them in the assets folder, or choose another file.", missing.join(", ")) });
    } else {
      items.push({ id: "assets", state: "ok", label: tr("PDFs and pictures go with the app ({1})", used) });
    }
  }

  if (c.undescribed !== undefined) {
    const n = c.undescribed.length;
    items.push(
      n === 0
        ? { id: "docs", state: "ok", label: tr("The app and every screen have a description") }
        : { id: "docs", state: "warn", label: tr("{1} without a description", n), detail: tr("{1}. Descriptions appear in the diagrams and the generated docs; add them in the Inspector.", c.undescribed.join(", ")) },
    );
  }
  return items;
}

// --- Last publish, per package name (localStorage) -------------------------------------------

export const PUBLISHED_PREFIX = "gembarq.studio.published:";

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function lastPublish(name: string, s: Storage | undefined = storage()): PublishRecord | null {
  try {
    const raw = s?.getItem(PUBLISHED_PREFIX + name);
    const v = raw ? (JSON.parse(raw) as PublishRecord) : null;
    return v && typeof v.version === "string" && v.inventory ? v : null;
  } catch {
    return null;
  }
}

export function recordPublish(r: PublishRecord, s: Storage | undefined = storage()): void {
  try {
    s?.setItem(PUBLISHED_PREFIX + r.name, JSON.stringify(r));
  } catch {
    // Not remembered; the next checklist treats it as a first publish.
  }
}

/** Source with the app header's version replaced (the Bump button). `null` if not found. */
export function withVersion(source: string, headerFrom: number, version: string): string | null {
  const head = source.slice(headerFrom);
  // The header span starts at its doc comments (`/// …`).
  const m = /^(?:\s|\/\/[^\n]*\n)*app\s+"(?:[^"\\]|\\.)*"\s+version\s+"([^"]*)"/.exec(head);
  if (!m) return null;
  const at = headerFrom + m[0].length - m[1]!.length - 1;
  return source.slice(0, at) + version + source.slice(at + m[1]!.length);
}
