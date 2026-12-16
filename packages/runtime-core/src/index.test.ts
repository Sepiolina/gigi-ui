import { describe, expect, it } from "vitest";
import { createRuntimeStatus } from "./index.js";

describe("@gigiui/runtime-core", () => {
  it("wires ir-types and host-bridge", () => {
    expect(createRuntimeStatus("fake")).toEqual({
      irVersion: 1,
      host: { kind: "fake", irVersion: 1 },
    });
  });
});
