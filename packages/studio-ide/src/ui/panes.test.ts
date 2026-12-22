import { fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LocalEngineClient } from "../engine/client.js";
import { MemoryStudioHost } from "../host.js";
import { loadWasm, memoryStorage, readRepoFile, wasmAvailable } from "../test-utils.js";
import type { StudioApi } from "./api.js";
import Studio from "./Studio.svelte";

// Newer Node versions have their own, empty `localStorage` that hides the test DOM's.
beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  return () => vi.unstubAllGlobals();
});

async function mount(src: string, engine = new LocalEngineClient(loadWasm())): Promise<StudioApi> {
  const host = new MemoryStudioHost({ "mes.gembarq": src }, "mes.gembarq");
  let api: StudioApi | undefined;
  render(Studio, { props: { host, engine, onReady: (a: StudioApi) => (api = a) } });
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
    // All in words (A-47).
    expect(within(login).getByText("login", { selector: ".label-tag" })).toBeTruthy();
    expect(within(login).getByRole("button", { name: 'Condition: local.badge == ""' }).textContent).toBe("If the badge is empty");
    expect(within(login).getByText("Otherwise")).toBeTruthy();
    expect(within(login).getByRole("button", { name: /^Question: match await Mes\.login/ }).textContent).toBe("Ask Mes for “login”");
    // What is sent is in the row, and the problems fold into one line (A-50).
    expect(login.querySelector(".sent")?.textContent).toBe("Sends badge: the badgeline id: the line");
    const fold = within(login).getByRole("button", { name: /^If something goes wrong \(2 rows\)/ });
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    expect(login.querySelector(".problems-list")?.textContent).toBe("the server says 401 (not signed in) · anything else goes wrong");
    expect(within(login).getAllByRole("button", { name: /^Pattern:/ })).toHaveLength(1);
    await fireEvent.click(fold);
    expect(within(login).getAllByRole("button", { name: /^Pattern:/ }).map((b) => b.textContent?.trim())).toEqual([
      "If it worked (“s” is the answer)",
      "If the server says 401 (not signed in)",
      "If anything else goes wrong",
    ]);

    // Change an action in its sentence: the text box needs no quotes.
    await fireEvent.click(within(login).getByRole("button", { name: 'Action: set local.error = "Scan or type your badge"' }));
    let before = api.store!.text;
    await edit(within(login).getByRole("textbox", { name: "New value" }), "Badge?");
    await waitFor(() => expect(api.store!.text).toContain('"Badge?"'));
    expect(changedLines(before, api.store!.text)).toEqual(['        set local.error = "Badge?"']);

    // Trigger, guard condition and policy.
    await api.store!.settled();
    before = api.store!.text;
    await fireEvent.click(within(login).getByRole("button", { name: "Trigger: sign_in.click" }));
    await fireEvent.click(within(login).getByRole("button", { name: "Write it as code" }));
    await edit(within(login).getByRole("textbox", { name: "Trigger" }), "badge.submit(value)");
    await waitFor(() => expect(api.store!.text).toContain("on badge.submit(value) as login drop_if_busy {"));
    expect(changedLines(before, api.store!.text)).toHaveLength(1);
    await api.store!.settled();
    const ev = await within(sheet).findByRole("listitem", { name: /on badge\.submit/ });
    // "+ condition" opens ready-made conditions in words, including the trigger's own value (A-45).
    await fireEvent.click(within(ev).getAllByRole("button", { name: "+ condition" })[0]!);
    const conds = within(ev).getByRole("dialog", { name: "Add a condition" });
    expect(within(conds).getByText("The actions run only when this is true.")).toBeTruthy();
    await fireEvent.click(within(conds).getByRole("option", { name: /If the value is not empty/ }));
    await waitFor(() => expect(api.store!.text).toContain('on badge.submit(value) as login drop_if_busy when value != "" {'));
    await api.store!.settled();
    await fireEvent.click(within(ev).getByRole("button", { name: "More for this event" }));
    await fireEvent.click(within(ev).getByRole("radio", { name: "Wait in line" }));
    await waitFor(() => expect(api.store!.text).toContain('as login queue when value != ""'));

    // Branches: add `else when` before the trailing else, then delete it.
    await api.store!.settled();
    before = api.store!.text;
    await fireEvent.click(within(ev).getByRole("button", { name: "+ Or if…" }));
    await fireEvent.click(within(within(ev).getByRole("dialog", { name: "Or if…" })).getByRole("option", { name: "If the badge is not empty" }));
    await waitFor(() => expect(api.store!.text).toContain('} else when local.badge != "" {} else {'));
    await api.store!.settled();
    const del = within(await within(sheet).findByRole("listitem", { name: /on badge\.submit/ })).getAllByRole("button", { name: "Delete branch" });
    await fireEvent.click(del[0]!);
    await waitFor(() => expect(api.store!.text).toBe(before));

    // One undo stack: undo reverts the sheet edits in order.
    await api.store!.settled();
    api.store!.undo();
    await waitFor(() => expect(api.store!.text).toContain('} else when local.badge != "" {} else {'));
  });

  it("adds an event, then its action, without any code (A-47)", async () => {
    const api = await mount(src);
    await fireEvent.click(screen.getByRole("tab", { name: "Events" }));
    const sheet = screen.getByRole("region", { name: "Event Sheet" });
    await fireEvent.click(within(sheet).getByRole("tab", { name: /^Login/ }));
    await fireEvent.click(within(sheet).getByRole("button", { name: "+ Event" }));
    const search = within(sheet).getByRole("searchbox", { name: "Search when should this happen?" });
    await fireEvent.input(search, { target: { value: "screen opens" } });
    await fireEvent.keyDown(search, { key: "Enter" });
    // The new event asks right away what should happen.
    const actions = await within(sheet).findByRole("dialog", { name: "Add an action" });
    await fireEvent.click(within(actions).getByRole("option", { name: "Show a message" }));
    const add = within(actions).getByRole("button", { name: "Add" }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    const words = within(actions).getByRole("textbox", { name: "Words" });
    await fireEvent.input(words, { target: { value: 'Say "hi"' } });
    await fireEvent.keyDown(words, { key: "Enter" });
    await waitFor(() => expect(api.store!.text).toMatch(/on station\.enter \{\s+toast\.info\("Say \\"hi\\""\)\s+\}/));

    // A copy lands below, and deleting it can be undone from the message.
    const ev = await within(sheet).findByRole("listitem", { name: /^Event 3: on station\.enter/ });
    ev.focus();
    await fireEvent.keyDown(ev, { key: "d", ctrlKey: true });
    const copy = await within(sheet).findByRole("listitem", { name: /^Event 4: on station\.enter/ });
    await api.store!.settled();
    await fireEvent.keyDown(copy, { key: "Delete" });
    await waitFor(() => expect(within(sheet).queryByRole("listitem", { name: /^Event 4/ })).toBeNull());
    await fireEvent.click(within(within(sheet).getByRole("status")).getByRole("button", { name: "Undo" }));
    expect(await within(sheet).findByRole("listitem", { name: /^Event 4/ })).toBeTruthy();
  });

  it("keeps a change made while the edit before it is still under way", async () => {
    // An engine that answers late, as on a slow PC.
    const engine = new LocalEngineClient(loadWasm());
    const apply = engine.applyCommand.bind(engine);
    engine.applyCommand = async (...a) => {
      await new Promise((r) => setTimeout(r, 60));
      return apply(...a);
    };
    const api = await mount(src, engine);
    await fireEvent.click(screen.getByRole("tab", { name: "Events" }));
    const sheet = screen.getByRole("region", { name: "Event Sheet" });
    await fireEvent.click(within(sheet).getByRole("tab", { name: /^Login/ }));
    const change = async (action: string, to: string) => {
      await fireEvent.click(within(sheet).getByRole("button", { name: `Action: ${action}` }));
      const panel = within(sheet).getAllByRole("dialog", { name: "Change this action" }).at(-1)!;
      await fireEvent.click(within(panel).getByRole("button", { name: "Write it as code" }));
      await edit(within(panel).getByRole("textbox", { name: "Action" }), to);
    };
    await fireEvent.click(within(sheet).getByRole("button", { name: /^If something goes wrong/ }));
    await change("set local.badge = code", 'set local.badge = "{code}!"');
    await change('set local.error = "Unknown badge"', 'set local.error = "Who is this?"');
    expect(api.store!.text).not.toContain("Who is this?");
    await waitFor(() => expect(api.store!.text).toContain('set local.error = "Who is this?"'));
    expect(api.store!.text).toContain('set local.badge = "{code}!"');
    await waitFor(() => expect(within(sheet).queryByRole("dialog")).toBeNull());
  });

  it("asks a server in a form, with known values filled in", async () => {
    const api = await mount(src);
    await fireEvent.click(screen.getByRole("tab", { name: "Events" }));
    const sheet = screen.getByRole("region", { name: "Event Sheet" });
    await fireEvent.click(within(sheet).getByRole("tab", { name: /^Login/ }));
    const scan = await within(sheet).findByRole("listitem", { name: /on badge_scanner\.scan/ });
    await fireEvent.click(within(scan).getByRole("button", { name: "+ Action" }));
    const dialog = within(scan).getByRole("dialog", { name: "Add an action" });
    await fireEvent.click(within(dialog).getByRole("option", { name: "Ask Mes for “login”" }));
    // `badge` came from `local.badge`; the line is still open and takes a suggestion.
    const line = within(dialog).getByRole("textbox", { name: "line id" });
    await fireEvent.input(line, { target: { value: "L1" } });
    await fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(api.store!.text).toContain('match await Mes.login({ badge: local.badge, line_id: "L1" }) {'));
    expect(api.store!.snapshot.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  it("adds an answer that does the same as another one (A-50)", async () => {
    const api = await mount(src);
    await fireEvent.click(screen.getByRole("tab", { name: "Events" }));
    const sheet = screen.getByRole("region", { name: "Event Sheet" });
    await fireEvent.click(within(sheet).getByRole("tab", { name: /^Login/ }));
    const login = await within(sheet).findByRole("listitem", { name: /on sign_in\.click/ });
    await fireEvent.click(within(login).getByRole("button", { name: "+ Another answer" }));
    await fireEvent.click(within(login).getByRole("option", { name: "If it took too long" }));
    // Err(e) uses `e`, which a timeout does not have, so only the 401 row can be copied.
    const same = within(login).getByRole("dialog", { name: "Do the same as…" });
    expect(within(same).getAllByRole("option").map((o) => o.textContent?.trim())).toEqual(["“If the server says 401 (not signed in)” (3 actions)", "Something else: add the actions next"]);
    await fireEvent.click(within(same).getAllByRole("option")[0]!);
    await waitFor(() => expect(api.store!.text).toMatch(/Err\(Timeout\) => \{\s+set local\.error = "Unknown badge"/));
    await api.store!.settled();
    // Before the row for everything else, or it would never run.
    expect(api.store!.text.indexOf("Err(Timeout)")).toBeLessThan(api.store!.text.indexOf("Err(e) =>"));
    expect(api.store!.snapshot.diagnostics.filter((d) => d.severity === "error" || d.code === "W3002")).toEqual([]);
    expect(await within(login).findByRole("button", { name: "Pattern: Err(Timeout)" })).toBeTruthy();
    // One undo takes it back.
    api.store!.undo();
    await waitFor(() => expect(api.store!.text).toBe(src));
  });

  it("makes a field while adding an action (A-50)", async () => {
    const api = await mount(src);
    await fireEvent.click(screen.getByRole("tab", { name: "Events" }));
    const sheet = screen.getByRole("region", { name: "Event Sheet" });
    await fireEvent.click(within(sheet).getByRole("tab", { name: /^Login/ }));
    const scan = await within(sheet).findByRole("listitem", { name: /on badge_scanner\.scan/ });
    await fireEvent.click(within(scan).getByRole("button", { name: "+ Action" }));
    const dialog = within(scan).getByRole("dialog", { name: "Add an action" });
    await fireEvent.click(within(dialog).getByRole("option", { name: "Keep a value in a new field…" }));
    // A name that is taken is refused with a reason.
    await fireEvent.input(within(dialog).getByLabelText("Field name"), { target: { value: "badge" } });
    await fireEvent.click(within(dialog).getByRole("button", { name: "Add field" }));
    await waitFor(() => expect(within(dialog).getByRole("alert").textContent).toMatch(/already/));
    await fireEvent.input(within(dialog).getByLabelText("Field name"), { target: { value: "last_code" } });
    await fireEvent.click(within(dialog).getByRole("button", { name: "Add field" }));
    // Back in the sentence, with the new field picked.
    const words = await within(dialog).findByRole("textbox", { name: "New value" });
    await edit(words, "none yet");
    await waitFor(() => expect(api.store!.text).toContain('set local.last_code = "none yet"'));
    expect(api.store!.text).toMatch(/local \{[^}]*last_code: String = ""/);
  });

  it("finds and folds events, and moves between them with the arrow keys", async () => {
    await mount(src);
    await fireEvent.click(screen.getByRole("tab", { name: "Events" }));
    const sheet = screen.getByRole("region", { name: "Event Sheet" });
    await fireEvent.click(within(sheet).getByRole("tab", { name: /^ShopFloor/ }));
    const events = () => within(sheet).getAllByRole("listitem", { name: /^Event \d/ });
    const all = (await waitFor(() => events())).length;
    events()[0]!.focus();
    await fireEvent.keyDown(events()[0]!, { key: "ArrowDown" });
    await waitFor(() => expect(document.activeElement).toBe(events()[1]));
    await fireEvent.keyDown(events()[1]!, { key: "ArrowLeft" });
    expect(within(events()[1]!).getByText(/actions$/)).toBeTruthy();
    await fireEvent.input(within(sheet).getByRole("searchbox", { name: "Find an event" }), { target: { value: "timer ticks" } });
    expect(events().length).toBeLessThan(all);
    await fireEvent.input(within(sheet).getByRole("searchbox", { name: "Find an event" }), { target: { value: "zebra" } });
    expect(within(sheet).getByText(/No event has/)).toBeTruthy();
  });

  it("hides help lines for good and brings them back", async () => {
    await mount(src);
    await fireEvent.click(screen.getByRole("tab", { name: "Events" }));
    const sheet = screen.getByRole("region", { name: "Event Sheet" });
    await fireEvent.click(within(sheet).getByRole("button", { name: "Hide" }));
    expect(within(sheet).queryByText(/Read each event like a sentence/)).toBeNull();
    expect(localStorage.getItem("gembarq.studio.sheet")).toContain('"sheet"');
    await fireEvent.click(within(sheet).getByRole("button", { name: "Show help" }));
    expect(within(sheet).getByText(/Read each event like a sentence/)).toBeTruthy();
  });

  it("is read-only while the text has syntax errors", async () => {
    await mount(`${src}\nstation {{`);
    await fireEvent.click(screen.getByRole("tab", { name: "Events" }));
    const sheet = screen.getByRole("region", { name: "Event Sheet" });
    expect((within(sheet).getByRole("button", { name: "+ Event" }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(sheet).getAllByRole("button", { name: "More for this event" }).every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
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
    await fireEvent.click((await within(canvas).findByRole("button", { name: "Narrower" })));
    await waitFor(() => expect(api.store!.text).toContain("span: { sm: 11, lg: 7 }"));
  });
});
