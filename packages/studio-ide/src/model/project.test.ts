import { parseScenarioFile } from "@gembarq/mock-sim";
import { describe, expect, it } from "vitest";
import { MemoryStudioHost, projectRequestProblem } from "../host.js";
import { cleanAppName, newAppSource, projectFileAbout, projectNameProblem, projectSlug, scaffoldProject } from "./project.js";

describe("new project scaffold (A-33)", () => {
  it("derives folder names from app names", () => {
    expect(projectSlug("Line 7 Packing")).toBe("line-7-packing");
    expect(projectSlug("  Café Station!! ")).toBe("cafe-station");
    expect(projectSlug("สถานี")).toBe("");
    expect(projectNameProblem("")).toMatch(/name/);
    expect(projectNameProblem("สถานี")).toMatch(/letter or digit/);
    expect(projectNameProblem("Line 7")).toBeNull();
  });

  it("keeps quotes and braces out of the app name in the source", () => {
    expect(cleanAppName('My "best" {app}')).toBe("My best app");
    expect(newAppSource('A "b"')).toContain('app "A b" version "0.1.0" start Main');
  });

  it("writes the app, its mocks and the Git files", () => {
    const sc = scaffoldProject("Line 7 Packing");
    expect(sc.folder).toBe("line-7-packing");
    expect(sc.main).toBe("line-7-packing.gembarq");
    const byName = Object.fromEntries(sc.files.map((f) => [f.name, f.text]));
    expect(Object.keys(byName)).toEqual([
      "line-7-packing.gembarq",
      "line-7-packing.mocks.json",
      ".gitignore",
      ".gitattributes",
      "README.md",
    ]);
    // Nothing about AI unless it is asked for (A-51).
    for (const f of sc.files) expect(f.text, f.name).not.toMatch(/\bAI\b|AGENTS|CLAUDE|GEMINI|assistant/i);
    expect(byName["line-7-packing.gembarq"]).toContain('app "Line 7 Packing"');
    expect(parseScenarioFile(byName["line-7-packing.mocks.json"]!).ok).toBe(true);
    expect(byName[".gitignore"]).toContain("*.gembarq.pkg");
    expect(byName[".gitignore"]).toContain("*.ed25519");
    expect(byName[".gitattributes"]).toContain("eol=lf");
    expect(byName["README.md"]).toContain("git init");
    expect(byName["README.md"]).toContain("docs/README.md");
    expect(byName["README.md"]).toContain("gembarq-c doc --check");
    expect(projectRequestProblem({ folder: sc.folder, files: sc.files, main: sc.main })).toBeNull();
  });

  it("gives AI assistants a guide with this app's names when asked for (A-43, A-51)", () => {
    const sc = scaffoldProject("Line 7 Packing", { aiGuide: true });
    const byName = Object.fromEntries(sc.files.map((f) => [f.name, f.text]));
    const guide = byName["AGENTS.md"]!;
    expect(guide).toMatch(/^# Line 7 Packing: guide for AI coding assistants/);
    expect(guide).toContain("gembarq-c check line-7-packing.gembarq");
    expect(guide).toContain("`line-7-packing.mocks.json`");
    expect(guide).not.toMatch(/\{\{(app|main|mocks)\}\}/);
    for (const pointer of ["CLAUDE.md", "GEMINI.md"]) expect(byName[pointer]).toContain("@AGENTS.md");
    expect(byName["README.md"]).toContain("AGENTS.md");
    // The New project dialog says what every file is for.
    for (const f of sc.files) expect(projectFileAbout(f.name, sc.main)).not.toBe("");
    expect(projectFileAbout("AGENTS.md", sc.main)).toMatch(/AI/);
    // The mock file shown in the guide is one Studio accepts.
    const mock = /```json\n([\s\S]*?)\n```/.exec(guide)?.[1];
    expect(mock).toBeDefined();
    expect(parseScenarioFile(mock!).ok).toBe(true);
  });

  it("refuses paths and folders that are already used", async () => {
    expect(projectRequestProblem({ folder: "../x", files: [{ name: "a", text: "" }], main: "a" })).toMatch(/folder/);
    expect(projectRequestProblem({ folder: "x", files: [{ name: "a/b", text: "" }], main: "a/b" })).toMatch(/file name/);
    expect(projectRequestProblem({ folder: "x", files: [{ name: "a", text: "" }], main: "b" })).toMatch(/not one of/);
    const host = new MemoryStudioHost();
    const sc = scaffoldProject("Line");
    const f = await host.createProject({ folder: sc.folder, files: sc.files, main: sc.main });
    expect(f?.path).toBe("/projects/line/line.gembarq");
    expect(host.files.get("/projects/line/.gitignore")).toContain("*.gembarq.pkg");
    await expect(host.createProject({ folder: sc.folder, files: sc.files, main: sc.main })).rejects.toThrow(/not empty/);
    host.nextProjectParent = null;
    expect(await host.createProject({ folder: "other", files: sc.files, main: sc.main })).toBeNull();
  });
});
