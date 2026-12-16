import { describe, expect, it } from "vitest";
import { describeStudioApp } from "./index.js";

describe("@gigiui/studio-app", () => {
  it("mounts @gigiui/studio-ide", () => {
    expect(describeStudioApp().mockHostKind).toBe("mock");
  });
});
