import { describe, expect, it } from "vitest";
import { describeStudio } from "./index.js";

describe("@gembarq/studio-ide", () => {
  it("wires runtime-svelte and mock-sim", () => {
    const info = describeStudio();
    expect(info.rendererThemes).toContain("industrial-dark");
    expect(info.mockHostKind).toBe("mock");
  });
});
