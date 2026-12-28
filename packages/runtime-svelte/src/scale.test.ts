import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { heightFor } from "./fill-window.js";
import { screenScale, SPAN_FROM } from "./scale.js";

describe("one layout on every screen (A-58)", () => {
  it("draws a little larger on large screens and a little smaller on small ones", () => {
    expect(screenScale(1366, 768)).toBe(1);
    const steps = [[800, 600], [1280, 800], [1366, 768], [1920, 1080], [2560, 1440], [3840, 2160]].map(([w, h]) => screenScale(w!, h!));
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    expect(steps[0]).toBe(0.9);
    expect(steps[3]).toBeCloseTo(1.15);
    expect(screenScale(20_000, 20_000)).toBe(1.6);
    // The smaller side decides, so a screen standing upright is not blown up.
    expect(screenScale(1080, 1920)).toBeLessThan(1);
    // A test, or a tab that is not laid out.
    expect(screenScale(0, 0)).toBe(1);
  });

  it("changes columns at the same widths in the styles and in Studio", () => {
    const css = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "themes.css"), "utf8");
    for (const px of Object.values(SPAN_FROM)) expect(css).toContain(`@container gembarq-root (min-width: ${px}px)`);
  });

  it("shares what is left between filling widgets above each other", () => {
    expect(heightFor(null, 1000, 200, 2)).toBe(400);
    expect(heightFor(null, 1000, 900, 2)).toBe(250);
    expect(heightFor(0.5, 1000, 200, 2)).toBe(500);
  });

  it("gives a table what is really left, down to a few lines (A-78)", () => {
    expect(heightFor(null, 768, 500, 1, true)).toBe(268);
    expect(heightFor(null, 768, 700, 1, true)).toBe(200);
    expect(heightFor(null, 1000, 500, 2, true)).toBe(250);
    // A document or a picture that small is of no use, so that one still gets half the window.
    expect(heightFor(null, 768, 500)).toBe(384);
  });
});
