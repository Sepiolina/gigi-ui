import { describe, expect, it } from "vitest";
import type { ViewModel } from "@gembarq/ir-types/edit";
import type { LogRow, TraceRow } from "../preview/session.js";
import { mergeTimeline } from "./timeline.js";
import { logTarget } from "./trace-link.js";

const log = (seq: number, t: number): LogRow => ({ seq, t, level: "info", category: "event", msg: `l${seq}`, fields: {} });
const tr = (seq: number, t: number): TraceRow => ({ seq, t, source: "runtime", kind: "trigger", detail: `t${seq}` });

describe("timeline", () => {
  it("merges log lines and trace rows by time, trace first at the same millisecond", () => {
    const items = mergeTimeline([log(1, 5), log(2, 10), log(3, 30)], [tr(1, 0), tr(2, 10), tr(3, 40)]);
    expect(items.map((i) => i.key)).toEqual(["t1", "l1", "t2", "l2", "l3", "t3"]);
    expect(mergeTimeline([log(1, 1)], []).map((i) => i.key)).toEqual(["l1"]);
    expect(mergeTimeline([], [])).toEqual([]);
  });

  it("points a log line at its event, else its API endpoint, else its screen", () => {
    const node = (path: string) => ({ path, version: 1 });
    const ev = (path: string, triggerSrc: string, label?: string) => ({ node: node(path), triggerSrc, ...(label ? { label } : {}) });
    const view = {
      events: [ev("app/start", "app.start")],
      apis: [{ name: "Mes", node: node("api/Mes"), endpoints: [{ name: "login", node: node("api/Mes/login") }] }],
      stations: [
        {
          name: "Login",
          node: node("station:Login"),
          events: [ev("st/enter", "station.enter"), ev("st/login", "sign_in.click", "login"), ev("st/change", "change local.badge(o, n)")],
        },
      ],
    } as unknown as ViewModel;
    expect(logTarget(view, { event: "login", screen: "Login" })).toBe("st/login");
    expect(logTarget(view, { event: "Login.enter", screen: "Login" })).toBe("st/enter");
    expect(logTarget(view, { event: "change of local.badge", screen: "Login" })).toBe("st/change");
    expect(logTarget(view, { event: "app.start" })).toBe("app/start");
    expect(logTarget(view, { api: "Mes", endpoint: "login" })).toBe("api/Mes/login");
    expect(logTarget(view, { screen: "Login" })).toBe("station:Login");
    expect(logTarget(view, {})).toBeNull();
  });
});
