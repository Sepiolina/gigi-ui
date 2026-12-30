import { BUILTIN_DESCRIPTORS } from "@gembarq/ir-types";
import type { StationView, ViewModel, WidgetView } from "@gembarq/ir-types/edit";
import { describe, expect, it } from "vitest";
import {
  actionChoices,
  actionParts,
  conditionChoices,
  describeHead,
  describePattern,
  triggerBinders,
  wordParts,
  fillTemplate,
  matchesWidget,
  quickChoices,
  triggerChoices,
  nounWords,
  WIDGET_INFO,
} from "./catalog.js";
import { patternFromSource, testPattern } from "./patterns.js";
import { flowSteps } from "./canvas.js";
import { keepPlaces, splitPropRows, type PropRow } from "./inspector.js";

const node = (path: string) => ({ path }) as never;
const widget = (kind: string, id: string | null, children: WidgetView[] = []): WidgetView =>
  ({ kind, id, node: node(`w/${kind}`), props: [], children }) as unknown as WidgetView;

const station = {
  name: "ShopFloor",
  node: node("s/ShopFloor"),
  widgets: [widget("Grid", null, [widget("Button", "submit"), widget("Heading", null)])],
  behaviors: [{ kind: "KeyInput", name: "scanner", node: node("b/scanner"), props: [] }],
  locals: [{ name: "message", typeSrc: "String", node: node("f/message") }],
  events: [],
} as unknown as StationView;

const view = {
  stations: [{ ...station }, { ...station, name: "Login" }],
  globals: [{ name: "operator_id", typeSrc: "String", node: node("g/op") }],
  behaviors: [],
  events: [],
  enums: [],
} as unknown as ViewModel;

describe("picker catalog", () => {
  it("names every palette widget in plain words", () => {
    for (const kind of Object.keys(BUILTIN_DESCRIPTORS.widgets)) expect(WIDGET_INFO[kind]?.label, kind).toBeTruthy();
    expect(matchesWidget("DataTable", "table")).toBe(true);
    expect(matchesWidget("Heading", "title")).toBe(true);
    expect(matchesWidget("Heading", "dropdown")).toBe(false);
  });

  it("offers the triggers of named widgets, behaviors and fields in a station", () => {
    const t = triggerChoices(view, station);
    const srcs = t.map((x) => x.src);
    expect(srcs).toContain("station.enter");
    expect(srcs).toContain("submit.click");
    expect(srcs).toContain("scanner.scan(code)");
    expect(srcs).toContain("change local.message(old, new)");
    expect(srcs).toContain("change global.operator_id(old, new)");
    // Widgets without an id can't be referenced.
    expect(srcs.some((s) => s.startsWith("Heading"))).toBe(false);
    expect(t.find((x) => x.src === "scanner.scan(code)")?.label).toBe("When the scanner reads a code");
    expect(t.find((x) => x.src === "submit.click")?.label).toBe("When the submit button is pressed");
    expect(t.find((x) => x.src === "change global.operator_id(old, new)")?.label).toBe("When the operator id changes");
    expect(nounWords("drop", "FileDropZone")).toBe("the drop zone");
    expect(nounWords("badgeScanner", "KeyInput")).toBe("the badge scanner");
    expect(triggerChoices(view, null).map((x) => x.src)).toContain("app.start");
  });

  it("offers actions with templates where a value is needed", () => {
    const a = actionChoices(view, station);
    const set = a.find((x) => x.src === "set local.message = …")!;
    expect(set.needsInput).toBe(true);
    expect(a.find((x) => x.src === "goto Login")?.needsInput).toBe(false);
    expect(a.some((x) => x.src === "goto ShopFloor")).toBe(false);
    expect(a.find((x) => x.src === "audio.play(Cue.Pass)")?.label).toBe("Play the Pass sound");
    expect(a.find((x) => x.src === "scanner.clear()")?.label).toBe("Clear the scanner");
    expect(fillTemplate("set local.message = …")).toEqual({ text: "set local.message = ", cursor: 20 });
    expect(fillTemplate('toast.info("…")')).toEqual({ text: 'toast.info("")', cursor: 12 });
  });

  it("reads answer blocks as sentences (A-47)", () => {
    const v = { ...view, apis: [{ name: "Mes", endpoints: [], node: node("a/Mes") }] } as unknown as ViewModel;
    expect(describeHead("match await Mes.login({ badge: local.badge })", v)).toBe("Ask Mes for “login”");
    expect(describeHead("match await records.add(row)", v)).toBe("Save a record in records");
    expect(describeHead("for r in local.rows", v)).toBe("For each “r” in the rows");
    expect(describePattern("Ok(s)")).toBe("If it worked (“s” is the answer)");
    expect(describePattern("Ok(_)")).toBe("If it worked");
    expect(describePattern("Err(Status(401, _))")).toBe("If the server says 401 (not signed in)");
    expect(describePattern("Err(Timeout)")).toBe("If it took too long");
    expect(describePattern("Err(e)", true)).toBe("If anything else goes wrong");
    expect(describePattern("Verdict.Pass")).toBe("If it is Pass");
    expect(describePattern("Err(Status(c, m)) if c > 3")).toBeNull();
  });

  it("marks the values in a row's words", () => {
    expect(actionParts('set local.message = "Scan {n} now"')).toEqual([{ text: "Set the message to ", value: false }, { text: '"Scan {n} now"', value: true }]);
    expect(actionParts("wait 500ms")).toEqual([{ text: "Wait ", value: false }, { text: "500 milliseconds", value: true }]);
    expect(actionParts("set local.item = local.code")?.at(-1)).toEqual({ text: "the code", value: true });
    expect(wordParts('if the code starts with "SN" and 3').filter((p) => p.value).map((p) => p.text)).toEqual(['"SN"', "3"]);
  });

  it("offers conditions in words for the trigger's values, fields and devices (A-45)", () => {
    const fields = {
      ...station,
      locals: [
        { name: "serial", typeSrc: "String", node: node("f/serial") },
        { name: "count", typeSrc: "Int", node: node("f/count") },
        { name: "done", typeSrc: "Bool", node: node("f/done") },
        { name: "job", typeSrc: "Job?", node: node("f/job") },
      ],
      behaviors: [...station.behaviors, { kind: "Timer", name: "refresh", node: node("b/refresh"), props: [] }],
    } as unknown as StationView;
    const c = conditionChoices(view, fields, triggerBinders(view, fields, "scanner.scan(code)"));
    const by = (src: string) => c.find((x) => x.src === src);
    expect(by('code == ""')).toMatchObject({ label: "If the code is empty", group: "From this event", needsInput: false });
    expect(by('local.serial != ""')?.label).toBe("If the serial is not empty");
    expect(by("local.count > …")).toMatchObject({ label: "If the count is more than…", needsInput: true });
    expect(by("not local.done")?.label).toBe("If the done is off (false)");
    expect(by("local.job != none")?.label).toBe("If the job has a value");
    expect(by("refresh.running")?.label).toBe("If the refresh timer is running");
    expect(by("not refresh.running")?.label).toBe("If the refresh timer is not running");
    // A key binder offers the key test; no trigger means no trigger values.
    expect(conditionChoices(view, station, triggerBinders(view, station, "scanner.hotkey(key)")).find((x) => x.src === "key == Key.…")?.label).toBe("If the key is… (for example F12)");
    expect(conditionChoices(view, station, []).some((x) => x.group === "From this event")).toBe(false);
  });

  it("gives quick choices for booleans and built-in enums", () => {
    expect(quickChoices("Bool")?.map((c) => c.src)).toEqual(["true", "false"]);
    expect(quickChoices("Expr<Tone>")?.map((c) => c.src)).toContain("Tone.Danger");
    expect(quickChoices("Variant")?.[0]).toEqual({ label: "Primary", src: "Variant.Primary" });
    expect(quickChoices("String")).toBeNull();
  });

  const row = (name: string, exprSrc: string | null, required = false): PropRow => ({ name, exprSrc, required, unknown: false });

  it("folds the less common props under More", () => {
    const { main, more } = splitPropRows([row("text", null, true), row("span", "12"), row("variant", null), row("tone", null), row("visible", null)], ["variant"]);
    expect(main.map((r) => r.name)).toEqual(["text", "span", "variant"]);
    expect(more.map((r) => r.name)).toEqual(["tone", "visible"]);
  });

  it("keeps every setting where it is while it is set and cleared (A-63)", () => {
    const names = (l: readonly PropRow[]): string[] => l.map((r) => r.name);
    const first = splitPropRows([row("text", "\"a\""), row("size", null), row("tone", null)], ["size"]);
    const was = { main: names(first.main), more: names(first.more) };
    expect(was).toEqual({ main: ["text", "size"], more: ["tone"] });
    // On its own, a tone that is set would jump up to the first rows.
    const split = splitPropRows([row("text", null), row("size", null), row("tone", "Tone.Info"), row("icon", null)], ["size"]);
    const kept = keepPlaces(split, was);
    expect(names(kept.main)).toEqual(["text", "size"]);
    expect(names(kept.more)).toEqual(["tone", "icon"]);
    expect(kept.more[0]!.exprSrc).toBe("Tone.Info");
  });
});

describe("InputFlow in Studio (A-31)", () => {
  const flowStation = {
    ...station,
    behaviors: [
      { kind: "InputFlow", name: "sign_in", node: node("b/sign_in"), props: [{ name: "steps", exprSrc: "[badge, line,\n  go]" }] },
      { kind: "InputFlow", name: "broken", node: node("b/broken"), props: [{ name: "steps", exprSrc: "local.x" }] },
    ],
  } as unknown as StationView;

  it("reads each flow's steps in order for the canvas badges", () => {
    expect(flowSteps(flowStation)).toEqual([{ flow: "sign_in", steps: ["badge", "line", "go"] }]);
    expect(flowSteps(null)).toEqual([]);
  });

  it("names flow triggers and actions in plain words", () => {
    const t = triggerChoices(view, flowStation);
    expect(t.find((x) => x.src === "sign_in.completed")?.label).toBe("When the sign in flow is finished");
    expect(t.find((x) => x.src === "sign_in.step_changed(step)")?.label).toBe("When the sign in flow moves to another step");
    const a = actionChoices(view, flowStation);
    expect(a.find((x) => x.src === "sign_in.next()")?.label).toBe("Confirm the current step of the sign in flow");
    expect(a.find((x) => x.src === "sign_in.back()")?.label).toBe("Go back one step in the sign in flow");
    expect(a.find((x) => x.src === "sign_in.restart()")?.label).toBe("Restart the sign in flow");
  });

  it("offers three grouped visibility entries instead of repeating per widget", () => {
    const stationWithWidgets = {
      ...flowStation,
      widgets: [
        { kind: "Button", id: "save", node: node("w/save"), span: { from: 0, to: 1 }, props: [{ name: "text", exprSrc: '"Save"' }], children: [] },
        { kind: "Button", id: "retry", node: node("w/retry"), span: { from: 2, to: 3 }, props: [{ name: "text", exprSrc: '"Retry"' }], children: [] },
      ],
    } as unknown as StationView;
    const a = actionChoices(view, stationWithWidgets);
    expect(a.filter((x) => /\.(show|hide|toggle)\(\)$/.test(x.src)).map((x) => x.src)).toEqual([
      "….hide()",
      "….show()",
      "….toggle()",
    ]);
    expect(a.find((x) => x.src === "….hide()")?.also).toContain("retry");
  });

  it("offers ready-made patterns and tests a value against the written pattern", () => {
    const presets = quickChoices("String", "pattern")!;
    expect(presets.find((p) => p.label === "Exactly 8 digits")?.src).toBe('"[0-9]{{8}}"');
    expect(quickChoices("String", "label")).toBeNull();
    expect(patternFromSource('"[0-9]{{8}}"')).toBe("[0-9]{8}");
    expect(patternFromSource('"SN-\\\\d+"')).toBe("SN-\\d+");
    expect(patternFromSource('"a{x}"')).toBeNull(); // interpolation
    expect(patternFromSource("local.p")).toBeNull();
    expect(testPattern('"[0-9]{{8}}"', "12345678")).toBe(true);
    expect(testPattern('"[0-9]{{8}}"', "1234567")).toBe(false);
    expect(testPattern('"SN-\\\\d{{6}}"', "SN-123456")).toBe(true);
  });
});


describe("plain-language actions (A-32)", () => {
  it("reads common action rows in words and leaves the rest as code", async () => {
    const { describeAction, policyWords } = await import("./catalog.js");
    expect(describeAction("set local.phase = Phase.Busy")).toBe("Set the phase to Busy");
    expect(describeAction('log.warn("Unknown badge {local.badge}")')).toBe('Log a warning "Unknown badge {local.badge}"');
    expect(describeAction('log.info("Done")')).toBe('Log "Done"');
    expect(describeAction("audio.play(if local.fail_count == 0 then Cue.Pass else Cue.Fail)")).toBe(
      "Play the Pass sound if local.fail_count is 0, otherwise the Fail sound",
    );
    expect(describeAction("set global.operator_id = r.id")).toBe("Set the operator id to r.id");
    expect(describeAction("reset global.operator_name")).toBe("Put the operator name back to how it started");
    expect(describeAction("global.scans_today += 1")).toBe("Add 1 to the scans today");
    expect(describeAction("set global.scans_today += 1")).toBe("Add 1 to the scans today");
    expect(describeAction("goto Login")).toBe("Go to the Login screen");
    expect(describeAction("stop")).toBe("Stop here");
    expect(describeAction('toast.success("Saved")')).toBe('Show success "Saved"');
    expect(describeAction("audio.play(Cue.Error)")).toBe("Play the Error sound");
    expect(describeAction("poll.restart()", () => "Timer")).toBe("Restart the poll timer");
    expect(describeAction("receive.next()", () => "InputFlow")).toBe("Confirm the current step of the receive flow");
    expect(describeAction("save.hide()", () => "Button")).toBe("Hide the save button");
    expect(describeAction("save.show()", () => "Button")).toBe("Show the save button");
    expect(describeAction("save.toggle()", () => "Button")).toBe("Show or hide the save button");
    expect(describeAction("match await Mes.login(x) {")).toBeNull();
    expect(describeAction("uploader.upload(a, b)")).toBeNull();
    expect(policyWords("queue").label).toBe("If busy: wait in line");
    expect(policyWords("drop_if_busy").tip).toContain("drop_if_busy");
  });
});
