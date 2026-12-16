import { describe, expect, it } from "vitest";
import { createHostBridgeInfo } from "./index.js";

describe("@gigiui/host-bridge", () => {
  it("creates host bridge metadata linked to IR version", () => {
    expect(createHostBridgeInfo("fake")).toEqual({ kind: "fake", irVersion: 1 });
  });
});
