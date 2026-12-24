import type { FileReport } from "./command.js";
import { failure } from "./command.js";

/** Text for XML, without the control characters XML does not allow. */
function xml(text: string): string {
  // eslint-disable-next-line no-control-regex
  const clean = text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "");
  return clean.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\n/g, "&#10;");
}

/** A report in the JUnit format that build servers show. */
export function junit(reports: readonly FileReport[]): string {
  const suites = reports.map((r) => {
    const cases = r.results.map((t, i) => {
      const open = `    <testcase classname="${xml(r.file)}" name="${xml(t.name)}"`;
      if (t.ok) return `${open}/>`;
      const why = failure(r.tests[i]!, t);
      return `${open}>\n      <failure message="${xml(why[1] ?? why[0] ?? "")}">${xml(why.join("\n"))}</failure>\n    </testcase>`;
    });
    for (const e of r.errors) cases.push(`    <testcase classname="${xml(r.file)}" name="The app can run">\n      <error message="${xml(e)}"/>\n    </testcase>`);
    return `  <testsuite name="${xml(r.file)}" tests="${cases.length}" failures="${r.results.filter((t) => !t.ok).length}" errors="${r.errors.length}">\n${cases.join("\n")}\n  </testsuite>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites>\n${suites.join("\n")}\n</testsuites>\n`;
}
