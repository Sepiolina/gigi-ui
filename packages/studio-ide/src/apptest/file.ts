import type { RawStep } from "./recorder.js";

/** The file with the tests of an app: `<app>.tests.json` next to it. */
export function testsFileName(sourceName: string): string {
  return `${sourceName.replace(/\.gembarq$/, "")}.tests.json`;
}

/** A test as it is written in the file. */
export interface RawTest {
  readonly name: string;
  readonly about?: string;
  readonly scenario?: string;
  readonly steps: readonly RawStep[];
}

/** `{ "press": "Save" }` */
function inLine(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(inLine).join(", ")}]`;
  if (typeof v !== "object" || v === null) return JSON.stringify(v) ?? "null";
  const fields = Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${inLine(x)}`);
  return fields.length ? `{ ${fields.join(", ")} }` : "{}";
}

/** The text of a tests file: one step on a line, so a change is easy to see in version control. */
export function testsText(tests: readonly RawTest[]): string {
  const one = ({ steps, ...more }: RawTest): string => {
    const head = Object.entries(more).map(([k, v]) => `      ${JSON.stringify(k)}: ${inLine(v)},\n`);
    const list = steps.map((s) => `        ${inLine(s)}`).join(",\n");
    return `    {\n${head.join("")}      "steps": [${steps.length ? `\n${list}\n      ` : ""}]\n    }`;
  };
  return tests.length ? `{\n  "tests": [\n${tests.map(one).join(",\n")}\n  ]\n}\n` : `{\n  "tests": []\n}\n`;
}

/** The tests in a file whose text `readTests` found no mistakes in. */
export function rawTests(text: string | null): RawTest[] {
  if (text === null || text.trim() === "") return [];
  return (JSON.parse(text) as { tests: RawTest[] }).tests;
}
