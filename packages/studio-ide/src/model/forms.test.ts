import { beforeAll, describe, expect, it } from "vitest";
import type { ViewModel } from "@gembarq/ir-types/edit";
import { LocalEngineClient } from "../engine/client.js";
import { loadWasm, readRepoFile, wasmAvailable } from "../test-utils.js";
import { insideBlock, scopeAt, type PlaceScope } from "./complete.js";
import { choicesOf, durationOf, formFor, isComplete, textOf, textSource, type Form } from "./forms.js";

const src = readRepoFile("examples/mes_station_rest.gembarq");

/** The form as one line: `Set [message] to <"Hi">`. */
function line(f: Form | null): string {
  if (!f) return "code";
  return f.parts.map((p) => (p.kind === "text" ? p.text : p.kind === "choice" ? `[${p.options.find((o) => o.src === p.src)?.label}]` : `<${p.src}>`)).join(" ");
}

describe("values", () => {
  it("reads and writes texts and times", () => {
    expect(textOf('"Say \\"hi\\" {code}"')).toBe('Say "hi" {code}');
    expect(textSource('Say "hi"')).toBe('"Say \\"hi\\""');
    expect(textOf('"a" + "b"')).toBeNull();
    expect(durationOf("250ms")).toEqual({ n: "250", unit: "ms" });
    expect(durationOf("1m30s")).toBeNull();
  });
});

describe.runIf(wasmAvailable)("forms", () => {
  let view: ViewModel;
  let scan: PlaceScope;
  let answer: PlaceScope;
  beforeAll(async () => {
    view = (await new LocalEngineClient(loadWasm()).open("mem://a", src)).view;
    const ev = view.stations[1]!.events[1]!;
    scan = scopeAt(view, insideBlock(src, ev.span));
    const m = ev.body.find((b) => b.kind === "match")!;
    answer = scopeAt(view, insideBlock(src, m.arms![0]!.span, m.arms![0]!.condSrc));
  });

  it("shows simple actions as a sentence with blanks", () => {
    expect(line(formFor("action", view, scan, 'set local.message = "Submitting {code}…"'))).toBe('Set [message] to <"Submitting {code}…">');
    expect(line(formFor("action", view, scan, "set global.scans_today += 1"))).toBe("Set [scans today (whole app)] [up by] <1>");
    expect(line(formFor("action", view, scan, "goto Login"))).toBe("Go to the screen [Login]");
    expect(line(formFor("action", view, scan, 'toast.info("…")'))).toBe("Show [a message] that says <…>");
    expect(line(formFor("action", view, scan, "wait 2s"))).toBe("Wait <2s>");
    expect(line(formFor("action", view, scan, "let last_code = code"))).toBe("Keep <code> as “last code”");
    expect(formFor("action", view, scan, "let last_code = code")!.with("value", '"A"')).toBe('let last_code = "A"');
    expect(line(formFor("action", view, scan, "let x = await Mes.other()"))).toBe("code");
    expect(line(formFor("action", view, scan, "let x = (1 + 2) * 3"))).toBe("code");
    // Login's own field cannot be changed from here.
    expect(line(formFor("action", view, scan, "set global.line_id = none"))).toBe("code");
  });

  it("writes the source back, clearing a value that no longer fits", () => {
    const f = formFor("action", view, scan, 'set local.message = "Hi"')!;
    expect(f.with("value", "code")).toBe("set local.message = code");
    expect(f.with("place", "local.phase")).toBe("set local.phase = …");
    expect(isComplete(f.with("place", "local.phase"))).toBe(false);
    expect(isComplete('set local.message = "Working…"')).toBe(true);
    expect(isComplete('toast.info("…")')).toBe(false);
    expect(choicesOf(view, "Phase")!.map((o) => o.label)).toEqual(["Idle", "Submitting", "Pass", "Fail"]);
  });

  it("shows conditions with the tests that suit the value", () => {
    const f = formFor("condition", view, scan, 'starts_with(code, "…")')!;
    expect(line(f)).toBe("If [the code] [starts with] <…>");
    expect(f.with("value", '"SN"')).toBe('starts_with(code, "SN")');
    expect(f.with("op", "empty")).toBe('code == ""');
    expect(f.with("subject", "local.phase")).toBe("local.phase == …");
    expect(line(formFor("condition", view, scan, "local.active_item != none"))).toBe("If [the active item] [has a value]");
    expect(line(formFor("condition", view, scan, "not local.online"))).toBe("If [the online] [is off]");
    expect(line(formFor("condition", view, scan, "len(local.items) > 0"))).toBe("If [the items] [has items]");
    // Two conditions in one, or a name binding, stay code.
    expect(line(formFor("condition", view, scan, 'code != "" and local.online'))).toBe("code");
    expect(line(formFor("condition", view, scan, "global.line_id is Some(line)"))).toBe("code");
  });

  it("offers what a server answered", () => {
    expect(line(formFor("condition", view, answer, "r.verdict == ItemStatus.Passed"))).toBe("If [the verdict] [is] <ItemStatus.Passed>");
  });

  it("asks for each part of a request", () => {
    const f = formFor("action", view, scan, "match await Mes.scan({ serial: …, operator_id: …, line_id: … }) {\n  Ok(r) => {}\n  Err(e) => toast.error(e.message)\n}")!;
    expect(f.parts.map((p) => (p.kind === "text" ? p.text : p.label))).toEqual(["Ask Mes for “scan”", "serial", "operator id", "line id"]);
    expect(f.with("0.serial", "code")).toContain("Mes.scan({ serial: code, operator_id: …, line_id: … }) {\n");
  });

  it("shows and hides buttons and widgets with a sentence form", () => {
    const viewWithBtns = {
      ...view,
      stations: view.stations.map((st, idx) =>
        idx === 1
          ? {
              ...st,
              widgets: [
                ...st.widgets,
                {
                  kind: "Button",
                  id: "retry_btn",
                  node: { path: "s/1/w/99", kind: "WIDGET" },
                  span: { from: 0, to: 10 },
                  props: [{ name: "text", exprSrc: '"Retry Now"' }],
                  children: [],
                },
                {
                  kind: "Button",
                  id: null,
                  node: { path: "s/1/w/100", kind: "WIDGET" },
                  span: { from: 11, to: 20 },
                  props: [
                    { name: "text", exprSrc: '"Reset"' },
                    { name: "visible", exprSrc: "false" },
                  ],
                  children: [],
                },
              ],
            }
          : st,
      ),
    } as unknown as ViewModel;
    const shopScope = scopeAt(viewWithBtns, insideBlock(src, view.stations[1]!.events[1]!.span));
    const namedForm = formFor("action", viewWithBtns, shopScope, "retry_btn.hide()")!;
    expect(line(namedForm)).toBe("[Hide] [the retry btn button (Retry Now)]");
    expect(namedForm.with("verb", "show")).toBe("retry_btn.show()");
    expect(namedForm.with("verb", "toggle")).toBe("retry_btn.toggle()");

    const unnamedForm = formFor("action", viewWithBtns, shopScope, "….hide()", undefined, true)!;
    expect(unnamedForm.parts[1]?.kind === "choice" && unnamedForm.parts[1].options.some((o) => o.src === "@pick:s/1/w/100" && o.label.includes("starts hidden"))).toBe(true);
    expect(unnamedForm.with("target", "@pick:s/1/w/100")).toBe("@pick:s/1/w/100.hide()");

    const condForm = formFor("condition", viewWithBtns, shopScope, "not retry_btn.shown")!;
    expect(line(condForm)).toBe("If [the retry btn button] [is hidden]");
    expect(condForm.with("op", "on")).toBe("retry_btn.shown");
  });
});
