import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readRepoFile, repoRoot } from "../test-utils.js";
import { rawTests, testsFileName, testsText } from "./file.js";

describe("the tests file", () => {
  it("is named after the app", () => {
    expect(testsFileName("orders.gembarq")).toBe("orders.tests.json");
  });

  it("is written as the examples are, so saving a test changes nothing else", () => {
    const all = fs.readdirSync(path.join(repoRoot, "examples")).filter((f) => f.endsWith(".tests.json"));
    expect(all.length).toBeGreaterThan(5);
    for (const f of all) {
      const text = readRepoFile(`examples/${f}`);
      expect(testsText(rawTests(text)), f).toBe(text);
    }
  });

  it("can be empty", () => {
    expect(rawTests(null)).toEqual([]);
    expect(rawTests(testsText([]))).toEqual([]);
  });
});
