import { describe, expect, it } from "vitest";
import { IR_VERSION } from "./index.js";

describe("@gigiui/ir-types", () => {
  it("exports IR_VERSION 1", () => {
    expect(IR_VERSION).toBe(1);
  });
});
