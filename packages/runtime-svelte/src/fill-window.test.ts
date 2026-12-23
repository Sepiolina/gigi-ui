import { describe, expect, it } from "vitest";
import { heightFor, windowShare } from "./fill-window.js";
import { autoFit } from "./pdf/viewer.js";

const size = (variant: string): { $kind: string; type: string; variant: string } => ({ $kind: "builtin_enum", type: "Size", variant });

describe("heights that follow the window (A-56)", () => {
  it("reads a share from a Size, and fills without one", () => {
    expect([size("Small"), size("Medium"), size("Large"), size("Giant")].map((s) => windowShare(s as never))).toEqual([1 / 3, 1 / 2, 3 / 4, 1]);
    expect(windowShare(undefined)).toBeNull();
    expect(windowShare("tall")).toBeNull();
  });

  it("takes what other things leave, and half the window where that is little", () => {
    expect(heightFor(null, 768, 168)).toBe(600);
    expect(heightFor(null, 1080, 168)).toBe(912);
    expect(heightFor(null, 768, 700)).toBe(384);
    expect(heightFor(0.75, 800, 500)).toBe(600);
    expect(heightFor(1 / 3, 400, 0)).toBe(200);
  });
});

describe("the fit a document opens with", () => {
  const a4 = { width: 794, height: 1123 };
  it("shows the whole page where it stays readable", () => {
    expect(autoFit({ width: 1200, height: 900 }, a4)).toBe("page");
    expect(autoFit({ width: 900, height: 500 }, a4)).toBe("width");
  });
  it("shows the whole page when the width would hardly be larger", () => {
    expect(autoFit({ width: 420, height: 600 }, a4)).toBe("page");
    expect(autoFit({ width: 700, height: 500 }, { width: 1123, height: 794 })).toBe("page");
  });
});
