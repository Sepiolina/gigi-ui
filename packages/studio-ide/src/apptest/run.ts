import { texts, tr } from "../i18n/index.js";
import type { AppTest, TestStep } from "@gembarq/ir-types/edit";
import type { IrApp, IrWidget } from "@gembarq/ir-types";
import type { HttpRequestSpec } from "@gembarq/host-bridge";
import { parseScenarioFile, type MockResponseRule, type MockScenarioFile } from "@gembarq/mock-sim";
import {
  VirtualClock,
  fillIn,
  formatValue,
  isEnumValue,
  isBuiltinEnumValue,
  isTaggedValue,
  makeFileValue,
  openTab,
  pickFile,
  pressButton,
  pressEnter,
  type RuntimeValue,
} from "@gembarq/runtime-core";
import { PreviewSession } from "../preview/session.js";
import { starterScenarios } from "../preview/sample-mocks.js";
import { ScreenReader, sameText, type ShownWidget } from "./screen.js";

/**
 * Runs the tests of an app (A-66): the real runtime and the simulator of Preview, on a clock
 * that only moves when the test needs it to. A wait of an hour takes no time, and the same test
 * gives the same result on every computer. No DOM: Studio and `gembarq-test` both use it.
 */

/** What one step did. */
export interface StepResult {
  readonly state: "passed" | "failed" | "skipped";
  /** Why it failed, for a person. */
  readonly message?: string;
}

/** What one test did. */
export interface TestResult {
  readonly name: string;
  readonly ok: boolean;
  readonly steps: readonly StepResult[];
  /** Why it could not start, or what broke in the app; a failed step has its own message. */
  readonly problem?: string;
  /** What the operator could read when it failed. */
  readonly shown?: readonly string[];
  /** The screen that was open when it failed. */
  readonly screen?: string | null;
}

/** How long a step waits for the app, on the test's clock: a button that opens, a text that comes. */
export const PATIENCE_MS = 5_000;
/** How long requests and `wait` actions may take after a step, on the test's clock. */
const QUIET_MS = 10 * 60_000;
/** A test that takes this long in real time is stuck. */
const STUCK_MS = 20_000;
/** Every test starts at the same time: Monday 5 January 2026, 8:00, where it runs. */
const START = () => new Date(2026, 0, 5, 8, 0, 0).getTime();

class StepError extends Error {}
/** The step can never work, so waiting does not help. */
class HopelessError extends StepError {}

/** Lets everything that is ready run. Promises and messages of the runtime need no real time. */
function turn(): Promise<void> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(0);
  });
}

const list = (names: readonly string[]): string => {
  const some = [...new Set(names.filter((n) => n !== ""))];
  if (some.length === 0) return tr("none");
  return some.slice(0, 8).map((n) => `“${n}”`).join(", ") + (some.length > 8 ? ", …" : "");
};

/** What a step can look for: its name, for many of them, and before a list of those on the screen. */
const THINGS = texts("all", {
  button: { one: "button", many: "buttons", here: "Buttons here" },
  field: { one: "field", many: "fields", here: "Fields here" },
  list: { one: "list", many: "lists", here: "Lists here" },
  switch: { one: "switch", many: "switches", here: "Switches here" },
  table: { one: "table", many: "tables", here: "Tables here" },
  file: { one: "file field", many: "file fields", here: "File fields here" },
});
type Thing = keyof typeof THINGS;

/** A value of the app as the tests file writes it. */
export function plainValue(v: RuntimeValue): unknown {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map((x) => plainValue(x));
  if (isEnumValue(v)) return v.name;
  if (isBuiltinEnumValue(v)) return v.variant;
  if (isTaggedValue(v)) return v.args.length ? { [v.ctor]: v.args.map((x) => plainValue(x)) } : v.ctor;
  if ("$kind" in v) return formatValue(v);
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plainValue(x as RuntimeValue)]));
}

/** `true` when `got` has everything `want` has. Lists must be the same length. */
function fits(want: unknown, got: unknown): boolean {
  if (typeof want !== "object" || want === null) return want === got || (typeof want === "number" && typeof got === "number" && Math.abs(want - got) < 1e-9);
  if (typeof got !== "object" || got === null) return false;
  if (Array.isArray(want)) return Array.isArray(got) && got.length === want.length && want.every((w, i) => fits(w, got[i]));
  return Object.entries(want).every(([k, w]) => fits(w, (got as Record<string, unknown>)[k]));
}

/** What a request carried, by the paths `path`, `query.x`, `headers.x`, `body` and `body.x`. */
export function sentValue(spec: HttpRequestSpec, path: string): unknown {
  const [head, ...rest] = path.split(".");
  const body = spec.body.kind === "json" ? spec.body.value : undefined;
  let v: unknown = head === "path" ? spec.path : head === "method" ? spec.method : head === "query" ? pairs(spec.query) : head === "headers" ? pairs(spec.headers) : head === "body" ? body : undefined;
  for (const key of rest) v = typeof v === "object" && v !== null ? (v as Record<string, unknown>)[key] : undefined;
  return v;
}

function pairs(x: unknown): unknown {
  return Array.isArray(x) && x.every((p) => Array.isArray(p)) ? Object.fromEntries(x as [string, unknown][]) : x;
}

class TestRun {
  private readonly clock = new VirtualClock(START());
  private readonly session: PreviewSession;
  private readonly screen: ScreenReader;
  private readonly started = performance.now();
  /** Requests that wait for their answer. */
  private asking = 0;
  /** Messages since the last thing the operator did: they are gone again after a moment. */
  private toasts: string[] = [];
  private readonly offs: (() => void)[] = [];

  constructor(
    private readonly ir: IrApp,
    mocks: MockScenarioFile,
    scenario: string | undefined,
  ) {
    this.session = new PreviewSession(
      { ir, mocks, ...(scenario !== undefined ? { scenario } : {}) },
      {
        clock: this.clock,
        schedule: (fn, ms, signal) => void this.clock.setTimeout(fn, ms, signal),
      },
    );
    const host = this.session.host;
    const send = host.httpRequest.bind(host);
    host.httpRequest = async (spec, signal) => {
      this.asking++;
      try {
        return await send(spec, signal);
      } finally {
        this.asking--;
      }
    };
    this.screen = new ScreenReader(() => this.session.runtime);
    this.offs.push(this.session.runtime.onToast((t) => this.toasts.push(t.text)));
  }

  async start(): Promise<void> {
    this.session.start();
    await this.quiet();
  }

  dispose(): void {
    for (const off of this.offs) off();
    this.session.dispose();
  }

  /** The first thing that broke inside the app, in words. */
  fault(): string | null {
    const row = this.session.log().find((r) => r.fields["fault"] !== undefined);
    return row ? row.msg : null;
  }

  shown(): string[] {
    return [...this.toasts, ...this.screen.texts()];
  }

  get station(): string | null {
    return this.session.runtime.currentStationName;
  }

  // ---- Time ----

  private notStuck(): void {
    if (performance.now() - this.started > STUCK_MS) throw new HopelessError(tr("The app does not come to rest, so the test was stopped after 20 seconds."));
  }

  /** Moves the clock to `until`, and lets the app do its work at each stop on the way. */
  private async advance(ms: number): Promise<void> {
    const until = this.clock.now() + ms;
    for (;;) {
      this.notStuck();
      const next = this.clock.nextDueAt;
      if (next === null || next > until) break;
      this.clock.advanceTo(Math.max(next, this.clock.now()));
      await turn();
    }
    this.clock.advanceTo(until);
    await turn();
  }

  /** Waits until no request and no event is on its way. A popup waits for the operator. */
  private async quiet(): Promise<void> {
    await turn();
    const until = this.clock.now() + QUIET_MS;
    while (this.asking > 0 || (this.session.runtime.isBusy && !this.session.runtime.alert)) {
      this.notStuck();
      const next = this.clock.nextDueAt;
      if (next === null || next > until) return;
      this.clock.advanceTo(Math.max(next, this.clock.now()));
      await turn();
    }
  }

  /** Tries `look` now, and again whenever the app may have moved on, for {@link PATIENCE_MS}. */
  private async wait<T>(look: () => T): Promise<T> {
    const until = this.clock.now() + PATIENCE_MS;
    for (;;) {
      this.notStuck();
      try {
        return look();
      } catch (e) {
        if (!(e instanceof StepError) || e instanceof HopelessError) throw e;
        const next = this.clock.nextDueAt;
        if (next === null || next > until) throw e;
        this.clock.advanceTo(Math.max(next, this.clock.now()));
        await turn();
      }
    }
  }

  // ---- Finding things ----

  /** The widget of one of `kinds` that `target` names. */
  private find(target: string, nth: number | null | undefined, kinds: readonly string[], what: Thing): ShownWidget {
    const all = this.screen.widgets().filter((s) => kinds.includes(s.widget.kind));
    const want = sameText(target);
    const hits = target.startsWith("#")
      ? all.filter((s) => s.widget.name === target.slice(1))
      : [all.filter((s) => sameText(s.label) === want), all.filter((s) => s.label === "" && sameText(s.widget.kind) === want)].find((h) => h.length > 0) ?? [];
    const where = this.station ?? "?";
    const { one, many, here } = THINGS[what];
    if (hits.length === 0) {
      const names = all.map((s) => s.label || (s.widget.name ? `#${s.widget.name}` : ""));
      throw new StepError(tr("There is no {1} “{2}” on the screen {3}. {4}: {5}.", one, target, where, here, list(names)));
    }
    // What the operator can get at is meant, when a popup stands in front of another one.
    const near = hits.filter((h) => !h.behind);
    if (nth == null && hits.length > 1 && near.length === 1) return near[0]!;
    if (nth == null && hits.length > 1) throw new StepError(tr("There are {1} {2} “{3}” on the screen {4}. Say which one with \"nth\": 1.", hits.length, many, target, where));
    const hit = hits[(nth ?? 1) - 1];
    if (!hit) throw new StepError(tr("There are only {1} {2} “{3}” on the screen {4}.", hits.length, many, target, where));
    return hit;
  }

  private usable(target: string, nth: number | null | undefined, kinds: readonly string[], what: Thing): IrWidget {
    this.noPopup();
    const hit = this.find(target, nth, kinds, what);
    if (hit.off) throw new StepError(tr("The {1} “{2}” cannot be used now: {3}.", THINGS[what].one, target, hit.off));
    const step = this.session.runtime.inputFlowStep(hit.widget.id);
    if (step?.state === "done") this.session.runtime.inputFlowReopen(hit.widget.id);
    return hit.widget;
  }

  private noPopup(): void {
    const p = this.session.runtime.alert;
    if (!p) return;
    throw new StepError(
      p.buttons.length
        ? tr("The popup “{1}” is in front of the screen. Press {2} first.", p.title, list(p.buttons))
        : tr("The popup “{1}” is in front of the screen. It needs its code first.", p.title),
    );
  }

  private endpoint(name: string): string {
    const all = this.ir.apis.flatMap((a) => a.endpoints.map((e) => `${a.name}.${e.name}`));
    if (!all.includes(name)) throw new HopelessError(tr("The app has no request {1}. Its requests: {2}.", name, list(all)));
    return name;
  }

  // ---- Steps ----

  async step(s: TestStep): Promise<void> {
    if (!s.check) this.toasts = [];
    await this.perform(s);
    await this.quiet();
  }

  private command(cmd: Parameters<PreviewSession["run"]>[0]): Promise<void> {
    return this.wait(() => {
      const err = this.session.run(cmd);
      if (err !== null) throw new StepError(err);
    });
  }

  private async perform(s: TestStep): Promise<void> {
    const rt = this.session.runtime;
    const target = s.target ?? "";
    const text = s.text ?? "";
    switch (s.kind) {
      case "press": {
        const how = await this.wait(() => {
          const popup = rt.alert;
          const i = popup ? popup.buttons.findIndex((b) => sameText(b) === sameText(target)) : -1;
          if (popup && i >= 0) return { popup, i };
          if (popup?.kind === "choose" && sameText(target) === sameText(rt.say("Close"))) return { popup, i };
          return { widget: this.usable(target, s.nth, ["Button", "LockPanel", "Popup"], "button") };
        });
        if (how.widget?.kind === "LockPanel") return rt.pressLock(how.widget.id);
        if (how.widget?.kind === "Popup") return rt.dismissPopup(how.widget.id);
        if (how.widget) return pressButton(rt, how.widget);
        if (how.i < 0) return rt.dismissAlert(how.popup.id);
        if (how.popup.kind !== "hold") return rt.pressAlert(how.popup.id, how.i);
        rt.holdAlert(how.popup.id, true);
        return this.advance(how.popup.holdMs);
      }
      case "type": {
        const w = await this.wait(() => this.usable(target, s.nth, ["TextInput", "NumberInput"], "field"));
        if (w.kind === "TextInput") {
          const max = this.screen.prop(w, "max_length");
          return fillIn(rt, w, typeof max === "number" ? [...text].slice(0, max).join("") : text);
        }
        const n = Number(text);
        if (!Number.isFinite(n)) throw new HopelessError(tr("“{1}” is not a number, and “{2}” takes only numbers.", text, target));
        return fillIn(rt, w, n);
      }
      case "enter": {
        const w = await this.wait(() => this.usable(target, s.nth, ["TextInput", "NumberInput", "Select", "Toggle"], "field"));
        const v = this.screen.value(w);
        pressEnter(rt, w, typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? v : w.kind === "NumberInput" ? 0 : "");
        return;
      }
      case "choose":
        return this.wait(() => {
          const w = this.usable(target, s.nth, ["Select"], "list");
          const raw = this.screen.prop(w, "options");
          const options = Array.isArray(raw) ? raw.map((o) => formatValue(o)) : [];
          const pick = options.find((o) => sameText(o) === sameText(text));
          if (pick === undefined) throw new StepError(tr("“{1}” has no choice “{2}”. It has: {3}.", target, text, list(options)));
          fillIn(rt, w, pick);
        });
      case "turn_on":
      case "turn_off": {
        const w = await this.wait(() => this.usable(target, s.nth, ["Toggle"], "switch"));
        const on = s.kind === "turn_on";
        if (this.screen.value(w) !== on) fillIn(rt, w, on);
        return;
      }
      case "open_tab":
        return this.wait(() => {
          this.noPopup();
          const all = this.screen.widgets().filter((x) => x.widget.kind === "Tabs").flatMap((x) => this.screen.tabs(x.widget).map((t) => ({ ...t, of: x.widget })));
          const t = all.find((x) => sameText(x.title) === sameText(target));
          if (!t) throw new StepError(tr("There is no tab “{1}” on the screen {2}. Tabs here: {3}.", target, this.station ?? "?", list(all.map((x) => x.title))));
          this.screen.tabPicked(t.of, t.key);
          openTab(rt, t.of, t.key);
        });
      case "pick_row":
        return this.wait(() => {
          this.noPopup();
          const only = target ? this.find(target, undefined, ["DataTable"], "table").widget : null;
          const rows = this.screen.rows().filter((r) => !only || r.table.widget === only);
          const want = sameText(text);
          const exact = rows.filter((r) => r.cells.some((c) => sameText(c) === want));
          const hits = exact.length ? exact : rows.filter((r) => r.cells.some((c) => sameText(c).includes(want)));
          const hit = hits[(s.nth ?? 1) - 1];
          if (!hit) {
            const none = s.nth ? tr("No row shows “{1}” {2} times.", text, s.nth) : tr("No row shows “{1}”.", text);
            throw new StepError(`${none} ${rows.length === 1 ? tr("The table has 1 row.") : tr("The table has {1} rows.", rows.length)}`);
          }
          rt.emitWidgetEvent(hit.table.widget.id, "row_selected", [hit.row]);
        });
      case "pick_file":
      case "open_file":
        return this.wait(() => {
          this.noPopup();
          const inList = this.screen.files().find((f) => f.file.name === text && (!target || f.list.widget.name === target.replace(/^#/, "")));
          if (inList) {
            const file = makeFileValue(inList.file);
            if (s.kind === "open_file") rt.emitWidgetEvent(inList.list.widget.id, "file_opened", [file]);
            else pickFile(rt, inList.list.widget, file);
            return;
          }
          const fields = this.screen.widgets().filter((x) => x.widget.kind === "FileField");
          const made = this.session.host.listFiles().find((f) => f.name === text);
          if (s.kind === "open_file" || fields.length === 0 || !made) {
            throw new StepError(tr("There is no file “{1}” to pick. Files: {2}.", text, list([...this.screen.files().map((f) => f.file.name), ...this.session.host.listFiles().map((f) => f.name)])));
          }
          pickFile(rt, target ? this.usable(target, undefined, ["FileField"], "file") : fields[0]!.widget, makeFileValue(made));
        });
      case "drop_files":
        return this.command({ kind: "drop", names: s.data as unknown as string[] });
      case "scan":
        return this.command({ kind: "scan", code: text });
      case "key":
        this.noPopup();
        return this.command({ kind: "hotkey", key: text });
      case "unlock": {
        const id = await this.wait(() => {
          const p = rt.alert;
          if (p?.kind !== "unlock") throw new StepError(tr("No popup that needs a code is open."));
          return p.id;
        });
        rt.tryAlertCode(id, text);
        return;
      }
      case "wait":
        return this.advance(s.ms ?? 0);
      case "scenario":
        return this.command({ kind: "scenario", name: target });
      case "answer":
        return this.command({ kind: "force", endpoint: this.endpoint(target), rule: s.data as MockResponseRule });
      case "next_file":
        return this.command({ kind: "next_pick", names: s.text == null ? null : [text] });
      case "next_save":
        return this.command({ kind: "next_save", outcome: text === "saved" ? "saved" : "cancelled" });
      case "message":
        return this.command({ kind: "sse", event: "message", data: s.data });
      case "new_file":
        return this.command({ kind: "watch", name: text });
      case "folder_away":
        return this.command({ kind: "folder", name: target, away: true });
      case "folder_back":
        return this.command({ kind: "folder", name: target, away: false });
      default:
        return this.check(s, target, text);
    }
  }

  private async check(s: TestStep, target: string, text: string): Promise<void> {
    const rt = this.session.runtime;
    switch (s.kind) {
      case "screen":
        if (!this.ir.stations.some((x) => x.name === target)) {
          throw new HopelessError(tr("The app has no screen {1}. Its screens: {2}.", target, list(this.ir.stations.map((x) => x.name))));
        }
        return this.wait(() => {
          if (this.station !== target) throw new StepError(tr("The screen is {1}, not {2}.", this.station ?? tr("none"), target));
        });
      case "see":
        return this.wait(() => {
          if (!this.shown().some((t) => sameText(t).includes(sameText(text)))) throw new StepError(tr("“{1}” is not on the screen.", text));
        });
      case "not_see":
        return this.wait(() => {
          const hit = this.shown().find((t) => sameText(t).includes(sameText(text)));
          if (hit !== undefined) throw new StepError(tr("“{1}” is on the screen.", hit));
        });
      case "can_press":
      case "cannot_press": {
        const can = s.kind === "can_press";
        return this.wait(() => {
          const hit = this.find(target, s.nth, ["Button", "LockPanel", "Popup"], "button");
          if (can && hit.off) throw new StepError(tr("“{1}” cannot be pressed: {2}.", target, hit.off));
          if (!can && !hit.off) throw new StepError(tr("“{1}” can be pressed.", target));
        });
      }
      case "value":
        return this.wait(() => {
          const got = this.place(target);
          if (!same(s.data, got)) throw new StepError(tr("It is {1}, not {2}.", JSON.stringify(got), JSON.stringify(s.data)));
        });
      case "sent": {
        this.endpoint(target);
        return this.wait(() => {
          const all = this.requests(target);
          const want = Object.entries((s.data as Record<string, unknown> | undefined) ?? {});
          const hits = all.filter((r) => want.every(([k, v]) => fits(v, sentValue(r, k))));
          if (s.times != null ? hits.length === s.times : hits.length > 0) return;
          if (all.length === 0) throw new StepError(tr("{1} was not sent.", target));
          if (hits.length > 0) throw new StepError(hits.length === 1 ? tr("{1} was sent 1 time, not {2}.", target, s.times!) : tr("{1} was sent {2} times, not {3}.", target, hits.length, s.times!));
          const last = all.at(-1)!;
          const wrong = want.filter(([k, v]) => !fits(v, sentValue(last, k))).map(([k]) => tr("{1} was {2}", k, JSON.stringify(sentValue(last, k)) ?? tr("not there")));
          throw new StepError(tr("{1} was sent, but {2}.", target, wrong.join(tr(" and "))));
        });
      }
      case "not_sent":
        this.endpoint(target);
        // A request may still be on its way behind a short timer.
        await this.advance(1_000);
        if (this.requests(target).length > 0) throw new StepError(tr("{1} was sent.", target));
        return;
      default:
        rt.trace.record(this.clock.now(), "test", `unknown step ${s.kind}`);
        throw new HopelessError(tr("This version cannot do the step \"{1}\".", s.kind));
    }
  }

  private requests(name: string): HttpRequestSpec[] {
    return this.session.host.requestHistory.filter((r) => `${r.api}.${r.endpoint}` === name);
  }

  private place(path: string): unknown {
    const rt = this.session.runtime;
    const [scope, name = "", ...rest] = path.split(".");
    const names = scope === "global" ? this.ir.globals.map((g) => g.name) : (rt.getCurrentStationDef()?.locals.map((l) => l.name) ?? []);
    if (!names.includes(name)) {
      const all = list(names.map((n) => `${scope}.${n}`));
      throw new StepError(
        scope === "global" ? tr("The app has no global.{1}. It has: {2}.", name, all) : tr("The screen {1} has no local.{2}. It has: {3}.", this.station ?? "?", name, all),
      );
    }
    let v: unknown = plainValue(scope === "global" ? rt.getGlobal(name) : rt.getLocal(name));
    for (const k of rest) v = typeof v === "object" && v !== null ? ((v as Record<string, unknown>)[k] ?? null) : null;
    return v;
  }
}

function same(want: unknown, got: unknown): boolean {
  if (typeof want === "number" || typeof want !== "object" || want === null) return fits(want, got);
  return fits(want, got) && fits(got, want);
}

/** Runs one test from the start of the app. Never throws. */
export async function runAppTest(ir: IrApp, mocks: MockScenarioFile, test: AppTest): Promise<TestResult> {
  const steps: StepResult[] = test.steps.map(() => ({ state: "skipped" }));
  const failed = (more: Omit<TestResult, "name" | "ok" | "steps">): TestResult => ({ name: test.name, ok: false, steps, ...more });
  if (test.scenario != null && !(test.scenario in mocks.scenarios)) {
    return failed({ problem: tr("There is no scenario “{1}”. Scenarios: {2}.", test.scenario, list(Object.keys(mocks.scenarios))) });
  }
  let run: TestRun | null = null;
  try {
    run = new TestRun(ir, mocks, test.scenario ?? undefined);
    await run.start();
    for (const [i, s] of test.steps.entries()) {
      try {
        await run.step(s);
      } catch (e) {
        if (!(e instanceof StepError)) throw e;
        steps[i] = { state: "failed", message: e.message };
      }
      const broke = run.fault();
      if (broke !== null) {
        const said = steps[i]?.message;
        steps[i] = { state: "failed", message: said ? `${said} ${broke}` : broke };
      }
      if (steps[i]?.state === "failed") return failed({ shown: run.shown(), screen: run.station });
      steps[i] = { state: "passed" };
    }
    const broke = run.fault();
    return broke !== null ? failed({ problem: broke, shown: run.shown(), screen: run.station }) : { name: test.name, ok: true, steps };
  } catch (e) {
    return failed({ problem: e instanceof Error ? e.message : String(e), ...(run ? { shown: run.shown(), screen: run.station } : {}) });
  } finally {
    run?.dispose();
  }
}

/** Runs tests one after the other, and tells `onResult` after each. */
export async function runAppTests(
  ir: IrApp,
  mocks: MockScenarioFile,
  tests: readonly AppTest[],
  onResult: (r: TestResult, index: number) => void = () => undefined,
): Promise<TestResult[]> {
  const out: TestResult[] = [];
  for (const [i, t] of tests.entries()) {
    const r = await runAppTest(ir, mocks, t);
    out.push(r);
    onResult(r, i);
  }
  return out;
}

/**
 * The scenarios for tests: the text of `<app>.mocks.json`, or made-up answers when there is no
 * such file, as Preview does.
 */
export function testMocks(ir: IrApp, text: string | null): { readonly mocks: MockScenarioFile } | { readonly error: string } {
  if (text === null || text.trim() === "") return { mocks: starterScenarios(ir) };
  const parsed = parseScenarioFile(text);
  return parsed.ok ? { mocks: parsed.file } : { error: parsed.errors[0] ?? tr("the scenario file has errors") };
}
