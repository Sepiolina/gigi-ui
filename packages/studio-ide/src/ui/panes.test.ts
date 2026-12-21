import { fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import { describe, expect, it } from "vitest";
import { LocalEngineClient } from "../engine/client.js";
import { MemoryStudioHost } from "../host.js";
import { loadWasm, readRepoFile, wasmAvailable } from "../test-utils.js";
import type { StudioApi } from "./api.js";
import Studio from "./Studio.svelte";

async function mount(src: string): Promise<StudioApi> {
  const host = new MemoryStudioHost({ "mes.gembarq": src }, "mes.gembarq");
  let api: StudioApi | undefined;
  render(Studio, { props: { host, engine: new LocalEngineClient(loadWasm()), onReady: (a: StudioApi) => (api = a) } });
  await waitFor(() => expect(api?.store).toBeTruthy());
  await waitFor(() => expect(screen.getByRole("tree")).toBeTruthy());
  return api!;
}

/** Lines that differ between two texts of the same length. */
function changedLines(before: string, after: string): string[] {
  const a = before.split("\n");
  const b = after.split("\n");
  expect(b).toHaveLength(a.length);
  return b.filter((l, i) => l !== a[i]);
}

async function edit(input: HTMLElement, value: string): Promise<void> {
  await fireEvent.input(input, { target: { value } });
  await fireEvent.keyDown(input, { key: "Enter" });
}

describe.runIf(wasmAvailable)("Event Sheet", () => {
  const src = readRepoFile("examples/mes_station_rest.gembarq");

  it("renders events as condition/action rows and edits them with one-line diffs", async () => {
    const api = await mount(src);
    await fireEvent.click(screen.getByRole("tab", { name: "Events" }));
    const sheet = screen.getByRole("region", { name: "Event Sheet" });
    await fireEvent.click(within(within(sheet).getByRole("tablist", { name: "Event scope" })).getByRole("tab", { name: /^Login/ }));

    // Rows: trigger, label, policy chip, sub-event branches and match arms in text order.
    const login = await within(sheet).findByRole("listitem", { name: /on sign_in\.click/ });
    expect(within(login).getByText("as login")).toBeTruthy();
    expect(within(login).getAllByText(/^when$|^else$/).map((e) => e.textContent)).toEqual(["when", "else"]);
    expect(within(login).getByText("match await Mes.login({ badge: local.badge, line_id: local.line })")).toBeTruthy();
    expect(within(login).getAllByRole("button", { name: /^Pattern:/ }).map((b) => b.textContent?.trim())).toEqual([
      "Ok(s)",
      "Err(Status(401, _))",
      "Err(e)",
    ]);

    // Edit an action in place.
    await fireEvent.click(within(login).getByRole("button", { name: 'Action: set local.error = "Scan or type your badge"' }));
    let before = api.store!.text;
    await edit(within(login).getByRole("textbox", { name: "Action" }), 'set local.error = "Badge?"');
    await waitFor(() => expect(api.store!.text).toContain('"Badge?"'));
    expect(changedLines(before, api.store!.text)).toEqual(['        set local.error = "Badge?"']);

    // Trigger, guard condition and policy.
    await api.store!.settled();
    before = api.store!.text;
    await fireEvent.click(within(login).getByRole("button", { name: "Trigger: sign_in.click" }));
    await edit(within(login).getByRole("textbox", { name: "Trigger" }), "badge.submit(value)");
    await waitFor(() => expect(api.store!.text).toContain("on badge.submit(value) as login drop_if_busy {"));
    expect(changedLines(before, api.store!.text)).toHaveLength(1);
    await api.store!.settled();
    const ev = await within(sheet).findByRole("listitem", { name: /on badge\.submit/ });
    // "+ condition" opens ready-made conditions in words, including the trigger's own value (A-45).
    await fireEvent.click(within(ev).getAllByRole("button", { name: "+ condition" })[0]!);
    const conds = within(ev).getByRole("dialog", { name: "Add a condition" });
    expect(within(conds).getByText(/decides whether this row's actions run/)).toBeTruthy();
    await fireEvent.click(within(conds).getByRole("option", { name: /If the value is not empty/ }));
    await waitFor(() => expect(api.store!.text).toContain('on badge.submit(value) as login drop_if_busy when value != "" {'));
    await api.store!.settled();
    await fireEvent.change(within(ev).getByLabelText("Policy"), { target: { value: "queue" } });
    await waitFor(() => expect(api.store!.text).toContain('as login queue when value != ""'));

    // Branches: add `else when` before the trailing else, then delete it.
    await api.store!.settled();
    before = api.store!.text;
    await fireEvent.click(within(ev).getByRole("button", { name: "Add else when" }));
    await waitFor(() => expect(api.store!.text).toContain("} else when true {} else {"));
    await api.store!.settled();
    const del = within(await within(sheet).findByRole("listitem", { name: /on badge\.submit/ })).getAllByRole("button", { name: "Delete branch" });
    await fireEvent.click(del[0]!);
    await waitFor(() => expect(api.store!.text).toBe(before));

    // One undo stack: undo reverts the sheet edits in order.
    await api.store!.settled();
    api.store!.undo();
    await waitFor(() => expect(api.store!.text).toContain("} else when true {} else {"));
  });

  it("is read-only while the text has syntax errors", async () => {
    await mount(`${src}\nstation {{`);
    await fireEvent.click(screen.getByRole("tab", { name: "Events" }));
    const sheet = screen.getByRole("region", { name: "Event Sheet" });
    expect((within(sheet).getByRole("button", { name: "+ Event" }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(sheet).getAllByRole("button", { name: "Delete event" }).every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
  });
});

describe.runIf(wasmAvailable)("Layout Canvas", () => {
  const src = readRepoFile("examples/mes_station_rest.gembarq");

  it("renders the station in design mode, selects widgets and previews state", async () => {
    await mount(src);
    const canvas = screen.getByRole("region", { name: "Layout Canvas" });
    await waitFor(() => expect(canvas.dataset["live"]).toBe("true"));
    // Login is the start station; hidden widgets stay on the canvas, dimmed.
    const frame = canvas.querySelector(".frame")!;
    await waitFor(() => expect(frame.querySelector('[data-widget-kind="TextInput"]')).toBeTruthy());
    expect(frame.querySelector('[data-widget-kind="StatusBanner"]')?.getAttribute("data-design-hidden")).toBe("true");

    // A pointer press on a widget selects it everywhere.
    await fireEvent.pointerDown(frame.querySelector('[data-widget-kind="Button"]')!, { button: 0 });
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    await waitFor(() => expect(within(inspector).getByRole("heading", { level: 3 }).textContent).toBe("Button #sign_in"));

    // State preview on ShopFloor: phase = Fail turns the banner red, without touching the text.
    await fireEvent.change(within(canvas).getByLabelText("Station"), { target: { value: "ShopFloor" } });
    await fireEvent.click(within(canvas).getByRole("button", { name: "State preview" }));
    const preview = await within(canvas).findByRole("complementary", { name: "State preview" });
    await fireEvent.change(within(preview).getByLabelText("local.phase", { exact: true }), { target: { value: "Fail" } });
    await waitFor(() => expect(frame.querySelector(".gembarq-banner")?.getAttribute("data-tone")).toBe("danger"));
    expect(frame.querySelector(".gembarq-banner")?.textContent?.trim()).toBe("Scan a serial number");
    await fireEvent.change(within(preview).getByLabelText("local.message", { exact: true }), { target: { value: "Leak test failed" } });
    await waitFor(() => expect(frame.querySelector(".gembarq-banner")?.textContent?.trim()).toBe("Leak test failed"));
    // Turning the preview off restores the initial state.
    await fireEvent.click(within(canvas).getByRole("button", { name: "State preview" }));
    await waitFor(() => expect(frame.querySelector(".gembarq-banner")?.getAttribute("data-tone")).toBe("neutral"));

    // The Event Sheet follows the station picked on the canvas (A-32).
    await fireEvent.click(screen.getByRole("tab", { name: "Events" }));
    const tabs = within(screen.getByRole("region", { name: "Event Sheet" })).getByRole("tablist", { name: "Event scope" });
    expect(within(tabs).getByRole("tab", { name: /^ShopFloor/ }).getAttribute("aria-selected")).toBe("true");
  });

  it("steps a grid child's span for the current breakpoint", async () => {
    const api = await mount(src);
    const canvas = screen.getByRole("region", { name: "Layout Canvas" });
    await waitFor(() => expect(canvas.dataset["live"]).toBe("true"));
    api.select("station:Login/layout/#badge");
    await fireEvent.click(await within(canvas).findByRole("button", { name: "Wider" }));
    await waitFor(() => expect(api.store!.text).toContain("span: { sm: 12, lg: 7 }"));
    await waitFor(() => expect(canvas.dataset["live"]).toBe("true"));
    await fireEvent.click(within(canvas).getByRole("radio", { name: "1024 × 768" }));
    await fireEvent.click(within(canvas).getByRole("button", { name: "Narrower" }));
    await waitFor(() => expect(api.store!.text).toContain("span: { sm: 11, lg: 7 }"));
  });
});
