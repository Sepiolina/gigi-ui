import { describe, expect, it } from "vitest";
import { describeStationApp } from "./index.js";

describe("@gigiui/station-app", () => {
  it("targets the tauri host bridge", () => {
    const info = describeStationApp();
    expect(info.hostKind).toBe("tauri");
    expect(info.themes).toContain("industrial-dark");
  });
});
