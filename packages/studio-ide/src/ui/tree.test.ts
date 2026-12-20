import { fireEvent, render, screen } from "@testing-library/svelte";
import { describe, expect, it } from "vitest";
import type { OutlineItem } from "../model/outline.js";
import ProjectTree from "./ProjectTree.svelte";

const leaf = (key: string, label: string, kind: string, detail?: string): OutlineItem => ({
  key,
  label,
  kind,
  path: key,
  children: [],
  ...(detail ? { detail } : {}),
});

const items: OutlineItem[] = [
  { key: "group:global", label: "Global state", kind: "group", children: [leaf("g1", "operator_id", "global", "String?")] },
  {
    key: "s1",
    label: "Login",
    kind: "station",
    path: "s1",
    children: [
      {
        key: "group:Login/layout",
        label: "Layout",
        kind: "group",
        children: [leaf("w1", "Button #sign_in", "widget"), leaf("w2", "TextInput #badge", "widget")],
      },
    ],
  },
];

describe("Outline", () => {
  it("filters rows by name, keeps their parents and opens collapsed ones", async () => {
    render(ProjectTree, {
      props: { items, selected: null, collapsed: new Set(["s1"]), onSelect: () => {}, onToggle: () => {} },
    });
    expect(screen.queryByRole("button", { name: "Button #sign_in" })).toBeNull();

    await fireEvent.input(screen.getByLabelText("Filter outline"), { target: { value: "sign" } });
    expect(screen.getByRole("button", { name: "Button #sign_in" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Login" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "TextInput #badge" })).toBeNull();
    expect(screen.queryByRole("button", { name: /operator_id/ })).toBeNull();

    // Types are searchable too.
    await fireEvent.input(screen.getByLabelText("Filter outline"), { target: { value: "string?" } });
    expect(screen.getByRole("button", { name: /operator_id/ })).toBeTruthy();

    await fireEvent.input(screen.getByLabelText("Filter outline"), { target: { value: "nothing-here" } });
    expect(screen.getByText(/Nothing matches/)).toBeTruthy();
  });
});
