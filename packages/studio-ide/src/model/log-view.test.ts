import { describe, expect, it } from "vitest";
import { logFieldsText, logLevelShown } from "./log-view.js";

describe("log view (A-38)", () => {
  it("shows levels at or above the floor", () => {
    expect(logLevelShown("error", "error")).toBe(true);
    expect(logLevelShown("warn", "error")).toBe(false);
    expect(logLevelShown("info", "info")).toBe(true);
    expect(logLevelShown("debug", "info")).toBe(false);
    expect(logLevelShown("trace", "debug")).toBe(true);
  });

  it("writes fields like the Instancer's text log", () => {
    expect(logFieldsText({ screen: "Login", event: "login", ms: 42, note: "two words", empty: "" })).toBe(
      'screen=Login event=login ms=42 note="two words" empty=""',
    );
  });
});
