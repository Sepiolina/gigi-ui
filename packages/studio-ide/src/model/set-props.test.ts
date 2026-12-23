import type { EditCommand } from "@gembarq/ir-types/edit";
import { describe, expect, it } from "vitest";
import type { DocumentStore } from "../document/store.js";
import { setProps } from "./set-props.js";

describe("several settings as one step (A-56)", () => {
  /** Takes a change only for the version it has now, as the engine does for a piece without a name. */
  function strict(failOn?: string) {
    const titles: string[] = [];
    const sent: EditCommand[] = [];
    const store = {
      snapshot: { viewVersion: 7 },
      settled: () => Promise.resolve(),
      asOneStep: (title: string, work: () => Promise<unknown>) => (titles.push(title), work()),
    };
    const run = (cmd: EditCommand): Promise<string | null> => {
      if (cmd.kind !== "set_prop" || cmd.node.version !== store.snapshot.viewVersion) return Promise.resolve("stale");
      if (cmd.prop === failOn) return Promise.resolve("no");
      sent.push(cmd);
      store.snapshot.viewVersion++;
      return Promise.resolve(null);
    };
    return { store: store as unknown as DocumentStore, run, titles, sent };
  }
  const node = { path: "station:Main/layout/0", version: 7 };
  const changes = [{ prop: "height", exprSrc: "420" }, { prop: "size", exprSrc: null }];

  it("follows the version each change leaves behind", async () => {
    const s = strict();
    expect(await setProps(s.store, s.run, node, changes, "Change the height")).toBeNull();
    expect(s.titles).toEqual(["Change the height"]);
    expect(s.sent.map((c) => (c.kind === "set_prop" ? [c.prop, c.node.version] : []))).toEqual([["height", 7], ["size", 8]]);
  });

  it("stops at the first one that is refused", async () => {
    const s = strict("height");
    expect(await setProps(s.store, s.run, node, changes, "x")).toBe("no");
    expect(s.sent).toEqual([]);
  });
});
