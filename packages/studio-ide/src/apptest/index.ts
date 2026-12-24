/** Tests of an app (A-66): run them without a screen. Used by Studio and by `gembarq-test`. */
export { runAppTest, runAppTests, testMocks, type StepResult, type TestResult } from "./run.js";
export { testApp, type AppFiles, type AppReport } from "./suite.js";
export { testsFileName, testsText, type RawTest } from "./file.js";
export { TestRecorder, type RawStep, type Recording } from "./recorder.js";
export { LocalEngineClient, type WasmEngineModule } from "../engine/client.js";
