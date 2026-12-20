import { describe, expect, it } from "vitest";
import { defaultInitial, joinFieldType, splitFieldType } from "./inspector.js";

describe("field form types (A-32)", () => {
  it("splits and joins the optional marker", () => {
    expect(splitFieldType("String?")).toEqual({ base: "String", optional: true });
    expect(splitFieldType(" List<Int> ")).toEqual({ base: "List<Int>", optional: false });
    expect(joinFieldType("Int", true)).toBe("Int?");
    expect(joinFieldType("Int", false)).toBe("Int");
    expect(joinFieldType("  ", true)).toBe("");
  });

  it("offers a starting value that fits the type", () => {
    expect(defaultInitial("String", false)).toBe('""');
    expect(defaultInitial("Int", false)).toBe("0");
    expect(defaultInitial("Float", false)).toBe("0.0");
    expect(defaultInitial("Bool", false)).toBe("false");
    expect(defaultInitial("Duration", false)).toBe("0s");
    expect(defaultInitial("List<String>", false)).toBe("[]");
    expect(defaultInitial("Phase", false, [{ name: "Phase", variants: ["Idle", "Busy"] }])).toBe("Phase.Idle");
    expect(defaultInitial("Anything", true)).toBe("none");
    expect(defaultInitial("Timestamp", false)).toBe("");
    expect(defaultInitial("Session", false, [{ name: "Session" }])).toBe("");
  });
});

describe("outline names (A-32)", () => {
  it("shows plain string literals without quotes and leaves other source alone", async () => {
    const { unquote } = await import("./outline.js");
    expect(unquote('"MES Station (REST)"')).toBe("MES Station (REST)");
    expect(unquote('"Say \\"hi\\""')).toBe('Say "hi"');
    expect(unquote('"Line {global.line}"')).toBe('"Line {global.line}"');
    expect(unquote("config.name")).toBe("config.name");
  });
});
