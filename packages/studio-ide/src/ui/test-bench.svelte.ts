import { errorText, message, tr } from "../i18n/index.js";
import type { AppTest } from "@gembarq/ir-types/edit";
import { rawTests, testsFileName, testsText, type RawTest } from "../apptest/file.js";
import { testApp } from "../apptest/suite.js";
import type { TestResult } from "../apptest/run.js";
import type { EngineClient } from "../engine/client.js";
import type { StudioHost } from "../host.js";

/** The app whose tests these are. */
export interface BenchApp {
  readonly client: EngineClient;
  readonly host: StudioHost;
  readonly path: string;
  readonly name: string;
}

/**
 * The tests of the open app in Preview (A-66). The file next to the app is the only place they
 * are kept: it is read again before each change and each run, so edits by hand are not lost.
 */
export class TestBench {
  tests = $state.raw<readonly AppTest[]>([]);
  /** What is wrong with the file, or why the app cannot run. */
  errors = $state.raw<readonly string[]>([]);
  /** The file has a mistake, so Studio does not write to it. */
  broken = $state(false);
  /** The newest result of each test, by its name. */
  results = $state.raw<Readonly<Record<string, TestResult>>>({});
  /** The text of the app the results are from. */
  ranVersion = $state<number | null>(null);
  running = $state(false);
  loaded = $state(false);

  constructor(private readonly app: () => BenchApp) {}

  get fileName(): string {
    return testsFileName(this.app().name);
  }

  get canSave(): boolean {
    return typeof this.app().host.writeCompanion === "function";
  }

  private async text(): Promise<string> {
    const { host, path } = this.app();
    return (await host.readCompanion?.(path, this.fileName).catch(() => null)) ?? "";
  }

  /** Reads the file. */
  async load(): Promise<string> {
    const text = await this.text();
    const read = await this.app().client.readTests(text);
    this.tests = read.tests;
    this.errors = read.errors;
    this.broken = read.errors.length > 0;
    this.loaded = true;
    return text;
  }

  /** Reads, changes and writes the file. Returns why it could not, or `null`. */
  private async change(edit: (tests: RawTest[]) => RawTest[]): Promise<string | null> {
    const { host, path } = this.app();
    if (!host.writeCompanion) return tr("Saving tests needs the desktop app.");
    const before = await this.load();
    if (this.broken) return tr("{1} has a mistake. Fix it first.", this.fileName);
    const res = await host.writeCompanion(path, this.fileName, testsText(edit(rawTests(before))));
    await this.load();
    return res.ok ? null : res.conflict ? tr("{1} changed on disk. Try again.", this.fileName) : message(res.message);
  }

  add(test: RawTest): Promise<string | null> {
    return this.change((all) => [...all, test]);
  }

  /** Puts a deleted test back where it was. */
  put(test: RawTest, index: number): Promise<string | null> {
    return this.change((all) => [...all.slice(0, index), test, ...all.slice(index)]);
  }

  async remove(name: string): Promise<{ readonly test: RawTest; readonly index: number } | string> {
    let gone: { test: RawTest; index: number } | null = null;
    const err = await this.change((all) => {
      const index = all.findIndex((t) => t.name.trim() === name);
      if (index >= 0) gone = { test: all[index]!, index };
      return all.filter((_, i) => i !== index);
    });
    return err ?? gone ?? tr("There is no test “{1}” any more.", name);
  }

  async rename(name: string, to: string): Promise<string | null> {
    const err = await this.change((all) => all.map((t) => (t.name.trim() === name ? { ...t, name: to } : t)));
    const old = this.results[name];
    if (err === null && old) this.results = { ...without(this.results, name), [to]: old };
    return err;
  }

  /** The scenarios that the tests name. */
  names(): readonly string[] {
    return [...new Set(this.tests.flatMap((t) => [...(t.scenario ? [t.scenario] : []), ...t.steps.flatMap((s) => (s.kind === "scenario" && s.target ? [s.target] : []))]))];
  }

  /** Scenarios got other names: the tests follow (A-73). */
  renameScenarios(to: (name: string) => string): Promise<string | null> {
    return this.change((all) => all.map((t) => withScenarios(t, to)));
  }

  /** Whether another test has this name already. */
  taken(name: string): boolean {
    return this.tests.some((t) => t.name === name.trim());
  }

  /** Runs all tests, or only the one called `only`. */
  async run(source: string, version: number, mocks: string | null, only?: string, scenario: (name: string) => string = (n) => n): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const { client, name } = this.app();
      const text = await this.load();
      // Scenarios with a new name that is not saved yet.
      const tests = this.names().some((n) => scenario(n) !== n) ? testsText(rawTests(text).map((t) => withScenarios(t, scenario))) : text;
      if (this.broken) return;
      // Results of an older text say nothing about this one.
      this.results = only === undefined || this.ranVersion !== version ? {} : without(this.results, only);
      this.ranVersion = version;
      const r = await testApp(
        client,
        { name, source, mocks, tests },
        (t) => only === undefined || t.name === only,
        (t) => (this.results = { ...this.results, [t.name]: t }),
      );
      this.errors = r.errors;
    } catch (e) {
      this.errors = [tr("The tests could not run: {1}", errorText(e))];
    } finally {
      this.running = false;
    }
  }
}

function without<T>(all: Readonly<Record<string, T>>, name: string): Record<string, T> {
  return Object.fromEntries(Object.entries(all).filter(([k]) => k !== name));
}

function withScenarios(t: RawTest, to: (name: string) => string): RawTest {
  return {
    ...t,
    ...(t.scenario !== undefined ? { scenario: to(t.scenario) } : {}),
    steps: t.steps.map((s) => ("scenario" in s && typeof s.scenario === "string" ? { ...s, scenario: to(s.scenario) } : s)),
  };
}
