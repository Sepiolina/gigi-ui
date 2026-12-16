import { describe, expect, it } from "vitest";
import { describeRenderer, SUPPORTED_THEMES } from "./index.js";

describe("@gigiui/runtime-svelte", () => {
  it("exposes both industrial themes", () => {
    const info = describeRenderer();
    expect(info.runtime.irVersion).toBe(1);
    expect(info.themes).toEqual(SUPPORTED_THEMES);
  });
});
