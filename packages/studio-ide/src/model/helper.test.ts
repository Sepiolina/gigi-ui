import { describe, expect, it } from "vitest";
import { LocalEngineClient } from "../engine/client.js";
import { loadWasm, readRepoFile, wasmAvailable } from "../test-utils.js";
import {
  chatBody,
  eventAt,
  eventSource,
  LANGUAGE_SHEET,
  extractCode,
  lineDiff,
  patchText,
  placeEvent,
  replyText,
  retryMessages,
  runHelper,
  scopeHeader,
  type ChatMessage,
} from "./helper.js";

const APP = `app "Counter" version "0.1.0" start Main

station Main {
  title = "Main"

  local {
    count: Int = 0
  }

  layout {
    Grid(cols: 12) {
      Text#total(text: "{local.count}")
      Button#add(text: "Add")
    }
  }

  events {
    on add.click {
      set local.count += 1
    }
  }
}

station Done {
  title = "Done"
}
`;

describe("helper text handling", () => {
  it("takes the first fenced block, or the whole reply", () => {
    expect(extractCode("Sure!\n```gembarq\non a.click {\n  stop\n}\n```\nMore text")).toBe("on a.click {\n  stop\n}");
    expect(extractCode("  on a.click { stop }  \n")).toBe("  on a.click { stop }");
  });

  it("re-indents an answer to sit where the event was", () => {
    expect(placeEvent("on a.click {\n  stop\n}", "    ")).toBe("on a.click {\n      stop\n    }");
    expect(placeEvent("\n    on a.click {\n      stop\n    }", "  ")).toBe("on a.click {\n    stop\n  }");
  });

  it("patches the event span and reports the new span", () => {
    const text = "x {\n  on a.click {}\n}\n";
    const from = text.indexOf("on");
    const to = text.indexOf("}") + 1;
    const r = patchText(text, { from, to }, "on a.click {\n  stop\n}");
    expect(r.text).toBe("x {\n  on a.click {\n    stop\n  }\n}\n");
    expect(r.text.slice(r.span.from, r.span.to)).toBe("on a.click {\n    stop\n  }");
  });

  it("builds retry messages and request bodies", () => {
    const first: ChatMessage[] = [{ role: "user", content: "q" }];
    const next = retryMessages(first, "a", ["line 1 of the event: bad"]);
    expect(next.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(next[2]!.content).toContain("- line 1 of the event: bad");
    expect(JSON.parse(chatBody({ url: "u", model: "m" }, first))).toMatchObject({ model: "m", stream: false });
    expect(replyText({ choices: [{ message: { content: "hi" } }] })).toBe("hi");
    expect(() => replyText({})).toThrow(/cannot read/);
  });

  it("dedents the event like the corpus does, and shares its language sheet", () => {
    const text = "s {\n    /// Doc.\n    on a.click {\n      stop\n    }\n}";
    const from = text.indexOf("///");
    expect(eventSource(text, { from, to: text.lastIndexOf("}") - 1 })).toBe("/// Doc.\non a.click {\n  stop\n}");
    // Generated from the file `gembarq-c corpus` reads; run `pnpm codegen:ir` after editing it.
    expect(LANGUAGE_SHEET).toBe(readRepoFile("crates/gembarq-c/src/language-sheet.txt").trimEnd());
  });

  it("diffs lines", () => {
    expect(lineDiff("a\nb\nc", "a\nx\nc")).toEqual([
      { kind: "same", text: "a" },
      { kind: "del", text: "b" },
      { kind: "add", text: "x" },
      { kind: "same", text: "c" },
    ]);
  });
});

describe.runIf(wasmAvailable)("helper with the real compiler", () => {
  const uri = "file:///counter.gembarq";

  it("lists the names in scope", async () => {
    const client = new LocalEngineClient(loadWasm());
    const snap = await client.open(uri, APP);
    const head = scopeHeader(snap.view, "Main");
    expect(head).toContain("local.count: Int");
    expect(head).toContain("add (Button)");
    expect(head).toContain("screens for goto: Main, Done");
    const at = eventAt(snap.view, APP.indexOf("set local.count"));
    expect(at?.station).toBe("Main");
  });

  it("sends compiler errors back until the answer compiles", async () => {
    const client = new LocalEngineClient(loadWasm());
    const snap = await client.open(uri, APP);
    const ev = eventAt(snap.view, APP.indexOf("set local.count"))!;
    const replies = [
      "```gembarq\non add.click {\n  set local.count += 1\n  goto done\n}\n```",
      "```gembarq\non add.click {\n  set local.count += 1\n  when local.count >= 10 {\n    goto Done\n  }\n}\n```",
    ];
    const seen: (readonly ChatMessage[])[] = [];
    let checks = 0;
    const result = await runHelper({
      text: APP,
      span: ev.event.span,
      view: snap.view,
      station: ev.station,
      request: "go to Done after ten presses",
      chat: (m) => {
        seen.push(m);
        return Promise.resolve(replies.shift()!);
      },
      check: async (text) => {
        checks++;
        const s = await client.open("helper:check", text);
        await client.close("helper:check");
        return s.diagnostics;
      },
    });
    expect(result.ok).toBe(true);
    expect(result.attempts).toHaveLength(2);
    expect(result.attempts[0]!.problems.join("\n")).toMatch(/line 3 of the event: .*Done/);
    expect(seen[1]!.at(-1)!.content).toContain("Did you mean");
    expect(checks).toBe(2);
    expect(result.text).toContain("    on add.click {\n      set local.count += 1\n      when local.count >= 10 {");
    const after = await client.open("file:///after.gembarq", result.text);
    expect(after.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  it("gives up after three answers", async () => {
    const client = new LocalEngineClient(loadWasm());
    const snap = await client.open(uri, APP);
    const ev = eventAt(snap.view, APP.indexOf("set local.count"))!;
    const result = await runHelper({
      text: APP,
      span: ev.event.span,
      view: snap.view,
      station: "Main",
      request: "x",
      chat: () => Promise.resolve("on add.click {\n  set local.nope = 1\n}"),
      check: async (text) => (await client.open("helper:check", text)).diagnostics,
    });
    expect(result.ok).toBe(false);
    expect(result.attempts).toHaveLength(3);
  });
});
