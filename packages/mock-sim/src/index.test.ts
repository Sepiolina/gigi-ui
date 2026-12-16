import { describe, expect, it } from "vitest";
import { createMockSimInfo } from "./index.js";

describe("@gigiui/mock-sim", () => {
  it("targets the mock host bridge", () => {
    expect(createMockSimInfo().host.kind).toBe("mock");
  });
});
