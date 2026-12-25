import { tr } from "../i18n/index.js";
import type { AppTest } from "@gembarq/ir-types/edit";
import type { IrApp } from "@gembarq/ir-types";
import type { EngineClient } from "../engine/client.js";
import { runAppTests, testMocks, type TestResult } from "./run.js";

/** Texts of an app and of the files next to it. */
export interface AppFiles {
  /** File name of the app, such as `orders.gembarq`. */
  readonly name: string;
  readonly source: string;
  /** Text of `<app>.mocks.json`, if there is one. */
  readonly mocks: string | null;
  /** Text of `<app>.tests.json`. */
  readonly tests: string;
}

/** What the tests of one app did. */
export interface AppReport {
  /** Why nothing could run: the app does not compile, or one of its files has a mistake. */
  readonly errors: readonly string[];
  readonly tests: readonly AppTest[];
  readonly results: readonly TestResult[];
}

/** Compiles an app and runs its tests, or those that `wanted` picks. Tells `onResult` after each. */
export async function testApp(
  engine: EngineClient,
  files: AppFiles,
  wanted: (test: AppTest) => boolean = () => true,
  onResult: (r: TestResult) => void = () => undefined,
): Promise<AppReport> {
  const failed = (errors: string[]): AppReport => ({ errors, tests: [], results: [] });
  const read = await engine.readTests(files.tests);
  if (read.errors.length > 0) return failed(read.errors);
  const uri = `apptest:${files.name}`;
  const snapshot = await engine.open(uri, files.source);
  try {
    const built = JSON.parse((await engine.build(uri, files.name)) ?? "{}") as { ir?: IrApp | null };
    if (!built.ir) {
      const errors = snapshot.diagnostics.filter((d) => d.severity === "error").map((d) => d.message);
      return failed([`${files.name} has errors, so it cannot run: ${errors.slice(0, 3).join("; ")}`]);
    }
    const mocks = testMocks(built.ir, files.mocks);
    if ("error" in mocks) return failed([tr("The scenario file cannot be used: {1}", mocks.error)]);
    const tests = read.tests.filter(wanted);
    return { errors: [], tests, results: await runAppTests(built.ir, mocks.mocks, tests, onResult) };
  } finally {
    await engine.close(uri);
  }
}
