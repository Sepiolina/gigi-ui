import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { LocalEngineClient } from "../engine/client.js";
import { loadWasm, readRepoFile, repoRoot, wasmAvailable } from "../test-utils.js";
import { testApp, type AppReport } from "./suite.js";

/** One of each widget that no example uses in a test. */
const ALL = `app "All" version "1.0.0" start Main { lang = 1 }
type Note = { text: String }
api Srv {
  base_url = "http://localhost"
  auth = profile("srv")
  SSE feed() "/feed" -> Note
  POST save(note: Note) "/notes" -> Unit
}
station Main {
  local {
    urgent: Bool = false
    picked: String = ""
    file: File? = none
    opened: String = ""
    note: String = ""
    notes: List<Note> = []
    ticks: Int = 0
    hidden: String = "Under the tab"
  }
  behaviors {
    HttpStream live { source: Srv.feed }
    FileWatcher inbox { dir: "inbox" }
    Folder logs { folder: "logs" }
    Timer clock { every: 1s, autostart: true }
  }
  layout {
    Toggle#urgent(label: "Urgent", bind: local.urgent)
    Text(text: "{local.opened} {local.note} {local.ticks}")
    FileField#file(label: "Report", bind: local.file)
    FileList#files(folder: logs)
    Tabs {
      Tab(title: "First") { Text(text: "One") }
      Tab(title: "Second") { Text(text: local.hidden); Button#go(text: "Go"); Button#go2(text: "Go") }
    }
    DataTable#t(rows: local.notes, row_key: "text") { Column(title: "Text", value: row.text) }
  }
  events {
    on station.enter { live.open(); inbox.start() }
    on live.message(m) { set local.note = m.text; set local.notes = [m] }
    on inbox.file_ready(f) { set local.opened = f.name }
    on files.file_opened(f) { set local.opened = "Opened {f.name}" }
    on clock.tick { set local.ticks += 1 }
    on go.click { match await Srv.save({ text: "x" }) { Ok(_) => stop; Err(_) => stop } }
    on go2.click { let _x = 1 / (local.ticks - local.ticks) }
  }
}
`;
const ALL_MOCKS = JSON.stringify({
  scenarios: { good: { "Srv.save": [{ status: 200 }], "Srv.feed": [{ events: [], keep_open: true }] } },
  folders: { logs: { "a.txt": "Hello" } },
});

const examples = fs
  .readdirSync(path.join(repoRoot, "examples"))
  .filter((f) => f.endsWith(".tests.json"))
  .map((f) => f.replace(".tests.json", ""));

/** What went wrong, short enough to read in a failed test. */
function trouble(r: AppReport) {
  return [
    ...r.errors,
    ...r.results
      .filter((t) => !t.ok)
      .map((t) => {
        const i = t.steps.findIndex((s) => s.state === "failed");
        return { test: t.name, step: i + 1, why: t.steps[i]?.message ?? t.problem, screen: t.screen, shown: t.shown };
      }),
  ];
}

describe.runIf(wasmAvailable)("tests of an app", () => {
  let engine: LocalEngineClient;

  const run = (steps: unknown[], more: object = {}): Promise<AppReport> =>
    testApp(engine, { name: "all.gembarq", source: ALL, mocks: ALL_MOCKS, tests: JSON.stringify({ tests: [{ name: "It works", steps, ...more }] }) });
  /** Why the last of `steps` fails; the others pass. */
  async function why(...steps: unknown[]): Promise<string | undefined> {
    const r = await run(steps);
    expect(r.errors).toEqual([]);
    expect(r.results[0]!.steps.map((s) => s.state)).toEqual(steps.map((_, i) => (i < steps.length - 1 ? "passed" : "failed")));
    return r.results[0]!.steps.at(-1)!.message;
  }
  beforeAll(() => {
    engine = new LocalEngineClient(loadWasm());
  });

  it.each(examples)("pass for the example %s", async (name) => {
    const mocks = path.join(repoRoot, "examples", `${name}.mocks.json`);
    const r = await testApp(engine, {
      name: `${name}.gembarq`,
      source: readRepoFile(`examples/${name}.gembarq`),
      mocks: fs.existsSync(mocks) ? fs.readFileSync(mocks, "utf8") : null,
      tests: readRepoFile(`examples/${name}.tests.json`),
    });
    expect(trouble(r)).toEqual([]);
    expect(r.results.length).toBeGreaterThan(0);
  });

  const rest = [
    { turn_on: "Urgent" },
    { value: "local.urgent", is: true },
    { turn_off: "Urgent" },
    { value: "local.urgent", is: false },
    { not_see: "Under the tab" },
    { open_tab: "Second" },
    { see: "under the TAB" },
    { message: { text: "Hello" } },
    { see: "Hello" },
    { pick_row: "Hello" },
    { new_file: "new.csv" },
    { see: "new.csv" },
    { pick_file: "a.txt" },
    { open_file: "a.txt" },
    { see: "Opened a.txt" },
    { wait: "1h" },
    { value: "local.ticks", is: 3600 },
    { press: "Go", nth: 1 },
    { sent: "Srv.save", with: { "body.text": "x" }, times: 1 },
  ];

  it("do every other kind of step, and an hour takes no time", async () => {
    const t = performance.now();
    expect(trouble(await run(rest))).toEqual([]);
    expect(performance.now() - t).toBeLessThan(5_000);
  });

  it("run every kind of step in one of these tests", async () => {
    const files = examples.map((n) => readRepoFile(`examples/${n}.tests.json`));
    files.push(JSON.stringify({ tests: [{ name: "x", steps: rest }] }));
    const used = new Set<string>();
    for (const f of files) for (const t of (await engine.readTests(f)).tests) for (const s of t.steps) used.add(s.kind);
    const schema = JSON.parse(readRepoFile("packages/ir-types/schema/edit.v1.schema.json")) as { definitions: Record<string, { oneOf: { enum?: string[]; const?: string }[] }> };
    const all = schema.definitions["TestStepKind"]!.oneOf.flatMap((o) => o.enum ?? [o.const ?? "?"]);
    expect(all.filter((k) => !used.has(k))).toEqual([]);
  });

  it("say what is wrong and what is there instead", async () => {
    expect(await why({ press: "Save" })).toBe("There is no button “Save” on the screen Main. Buttons here: none.");
    expect(await why({ open_tab: "Second" }, { press: "Go" })).toBe("There are 2 buttons “Go” on the screen Main. Say which one with \"nth\": 1.");
    expect(await why({ see: "Good" })).toBe("“Good” is not on the screen.");
    expect(await why({ not_see: "one" })).toBe("“One” is on the screen.");
    expect(await why({ screen: "Nowhere" })).toBe("The app has no screen Nowhere. Its screens: “Main”.");
    expect(await why({ value: "local.urgent", is: true })).toBe("It is false, not true.");
    expect(await why({ value: "local.nope", is: 1 })).toContain("The screen Main has no local.nope. It has: “local.urgent”");
    expect(await why({ sent: "Srv.save" })).toBe("Srv.save was not sent.");
    expect(await why({ sent: "Srv.nope" })).toContain("The app has no request Srv.nope.");
    expect(await why({ open_tab: "Second" }, { press: "Go", nth: 1 }, { sent: "Srv.save", with: { "body.text": "y" } })).toBe("Srv.save was sent, but body.text was \"x\".");
    expect(await why({ open_tab: "Second" }, { press: "Go", nth: 1 }, { not_sent: "Srv.save" })).toBe("Srv.save was sent.");
    expect(await why({ scan: "123" })).toContain("scan");
    expect(await why({ pick_row: "Hello" })).toBe("No row shows “Hello”. The table has 0 rows.");
    expect(await why({ pick_file: "b.txt" })).toContain("There is no file “b.txt” to pick.");
  });

  it("fail when something breaks inside the app, and leave the rest out", async () => {
    const r = await run([{ open_tab: "Second" }, { press: "Go", nth: 2 }, { see: "One" }]);
    expect(r.results[0]!.steps.map((s) => s.state)).toEqual(["passed", "failed", "skipped"]);
    expect(r.results[0]!.steps[1]!.message).toContain("Event failed: go2.click");
  });

  it("say why they cannot run at all", async () => {
    expect((await run([{ jump: "x" }])).errors[0]).toContain("step 1");
    expect((await run([{ see: "x" }], { scenario: "bad" })).results[0]!.problem).toBe("There is no scenario “bad”. Scenarios: “good”.");
    const broken = { name: "a.gembarq", source: ALL.replace("local.hidden)", "local.hiden)"), mocks: null, tests: JSON.stringify({ tests: [{ name: "x", steps: [{ see: "x" }] }] }) };
    expect((await testApp(engine, broken)).errors[0]).toContain("a.gembarq has errors, so it cannot run");
  });
});

describe.runIf(wasmAvailable)("the tests in the app-writing guide", () => {
  it("pass on its complete example", async () => {
    const guide = readRepoFile("templates/project/AGENTS.md");
    const block = (lang: string, has: string): string => [...guide.matchAll(/```(\w+)\n([\s\S]*?)```/g)].find((m) => m[1] === lang && m[2]!.includes(has))![2]!;
    const app = block("gembarq", "station Rework {");
    const r = await testApp(new LocalEngineClient(loadWasm()), { name: "guide.gembarq", source: app, mocks: null, tests: block("json", '"tests"') });
    expect(r.errors).toEqual([]);
    expect(r.results.map((t) => [t.name, t.steps.find((s) => s.message)?.message ?? t.problem ?? "passed"])).toEqual(r.tests.map((t) => [t.name, "passed"]));
    expect(r.results.length).toBe(2);
  });
});
