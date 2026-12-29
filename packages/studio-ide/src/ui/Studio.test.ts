import { fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeEngine } from "../document/fake-engine.js";
import { LocalEngineClient } from "../engine/client.js";
import { MemoryStudioHost } from "../host.js";
import { loadWasm, memoryStorage, readRepoFile, wasmAvailable } from "../test-utils.js";
import type { StudioApi } from "./api.js";
import { saveDraft } from "./drafts.js";
import Studio from "./Studio.svelte";

/** File → Open… (A-39: the file actions live in the File menu). */
async function fileOpen(): Promise<void> {
  await fireEvent.click(screen.getByRole("button", { name: "File" }));
  await fireEvent.click(await screen.findByRole("menuitem", { name: /^Open…/ }));
}

/** The + on the outline's Global state heading (A-39). */
async function addGlobalField(): Promise<void> {
  await fireEvent.click(screen.getAllByRole("button", { name: "Add an app value" })[0]!);
  await screen.findByLabelText("Field name");
}

async function mount(host: MemoryStudioHost, engine = new LocalEngineClient(loadWasm())) {
  let api: StudioApi | undefined;
  const titles: string[] = [];
  render(Studio, { props: { host, engine, onReady: (a: StudioApi) => (api = a), onTitle: (t: string) => titles.push(t) } });
  await waitFor(() => expect(api).toBeDefined());
  return { api: api!, titles };
}

beforeEach(() => {
  vi.stubGlobal("localStorage", memoryStorage());
  return () => vi.unstubAllGlobals();
});

describe("Studio shell", () => {
  it("starts empty and opens a file from the dialog", async () => {
    const host = new MemoryStudioHost({ "a.gembarq": "hello" });
    const { api } = await mount(host, new FakeEngine() as never);
    expect(screen.getByRole("heading", { name: "Make an app for your factory floor" })).toBeTruthy();
    host.nextDialogPath = "a.gembarq";
    await fileOpen();
    await waitFor(() => expect(api.store?.text).toBe("hello"));
    expect(screen.getByLabelText("Text view").textContent).toContain("hello");
  });
});

describe.runIf(wasmAvailable)("Studio shell with the engine", () => {
  const src = readRepoFile("examples/mes_station_rest.gembarq");

  it("moves an event up and down from its menu", async () => {
    const two = `app "T" version "0.1.0" start M

station M {
  local {
    n: Int = 0
  }
  layout {
    Text(text: "{local.n}")
    Button#up(text: "Up")
    Button#down(text: "Down")
  }
  events {
    on up.click {
      set local.n += 1
    }

    on down.click {
      set local.n -= 1
    }
  }
}
`;
    const { api } = await mount(new MemoryStudioHost({ "t.gembarq": two }, "t.gembarq"));
    await waitFor(() => expect(api.store).toBeTruthy());
    await fireEvent.click(await screen.findByRole("tab", { name: /^Events/ }));
    const menus = await screen.findAllByRole("button", { name: "More for this event" });
    expect(menus).toHaveLength(2);
    await fireEvent.click(menus[0]!);
    await fireEvent.click(await screen.findByRole("button", { name: /^Move down/ }));
    await waitFor(() => expect(api.store!.text.indexOf("down.click")).toBeLessThan(api.store!.text.indexOf("up.click")));
    await fireEvent.click((await screen.findAllByRole("button", { name: "More for this event" }))[1]!);
    await fireEvent.click(await screen.findByRole("button", { name: /^Move up/ }));
    await waitFor(() => expect(api.store!.text).toBe(two));
  });

  it("keeps a file that is opened again while it is open", async () => {
    const { api } = await mount(new MemoryStudioHost({ "mes.gembarq": src }, "mes.gembarq"));
    await waitFor(() => expect(api.store).toBeTruthy());
    await api.open({ path: "mes.gembarq", name: "mes.gembarq", text: src });
    await new Promise((r) => setTimeout(r, 20));
    expect(await api.store!.client.build(api.store!.uri, "mes.gembarq")).toBeDefined();
  });

  it("connects a server from the outline and changes a request in the Inspector", async () => {
    const host = new MemoryStudioHost({ "mes.gembarq": src, "mes.mocks.json": readRepoFile("examples/mes_station_rest.mocks.json") }, "mes.gembarq");
    const { api } = await mount(host);
    await waitFor(() => expect(screen.getByRole("tree")).toBeTruthy());

    // Cancel adds nothing; a name in use is refused.
    await fireEvent.click(screen.getAllByRole("button", { name: "Connect to a server" })[0]!);
    let form = await screen.findByRole("dialog", { name: "Connect to a server" });
    await fireEvent.input(within(form).getByLabelText("Name in this app"), { target: { value: "Mes" } });
    await fireEvent.click(within(form).getByRole("button", { name: "Next: a request" }));
    expect(within(form).getByRole("alert").textContent).toContain("already used");
    await fireEvent.keyDown(form, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.store!.text).toBe(src);

    // A request that sends a body, from the Inspector's page of the server.
    await fireEvent.click(within(screen.getByRole("tree")).getByRole("button", { name: /^Mes/ }));
    await fireEvent.click(await screen.findByRole("button", { name: "Add a request" }));
    form = await screen.findByRole("dialog", { name: "Send a request" });
    await fireEvent.change(within(form).getByLabelText("Method"), { target: { value: "POST" } });
    await fireEvent.input(within(form).getByLabelText("Address"), { target: { value: "/labels" } });
    await fireEvent.input(within(form).getByLabelText("Example of what is sent (JSON)"), { target: { value: '{ "copies": 1 }' } });
    await fireEvent.input(within(form).getByLabelText("Example answer (JSON)"), { target: { value: '{ "zplText": "^XA" }' } });
    await fireEvent.click(within(form).getByRole("button", { name: "Add request" }));
    await waitFor(() => expect(api.store!.text).toContain('POST send_label(data: SendLabelRequest) "/labels" -> SendLabelAnswer'));
    await waitFor(() => expect(host.files.get("mes.mocks.json")).toContain('"zplText": "^XA"'));

    // Changing its name keeps the rest.
    await fireEvent.click(await screen.findByRole("button", { name: "Change request…" }));
    form = await screen.findByRole("dialog", { name: /Change the request/ });
    await fireEvent.click(within(form).getByRole("button", { name: "More options" }));
    await fireEvent.input(within(form).getByLabelText("Name of the request"), { target: { value: "print" } });
    await fireEvent.change(within(form).getByLabelText("Example answer: how"), { target: { value: "none" } });
    await fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.store!.text).toContain('POST print(data: SendLabelRequest) "/labels" -> Unit'));
    expect(api.store!.snapshot.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  it("edits a widget prop in the Inspector: the text diff touches one line", async () => {
    const host = new MemoryStudioHost({ "mes.gembarq": src }, "mes.gembarq");
    const { api, titles } = await mount(host);
    await waitFor(() => expect(screen.getByRole("tree")).toBeTruthy());
    await fireEvent.click(screen.getByRole("button", { name: "Button #sign_in" }));
    const input = (await screen.findByLabelText("text")) as HTMLInputElement;
    expect(input.value).toBe('"Start shift"');
    await fireEvent.input(input, { target: { value: '"เริ่มกะ"' } });
    await fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(api.store?.text).toContain('"เริ่มกะ"'));
    const before = src.split("\n");
    const after = api.store!.text.split("\n");
    expect(after).toHaveLength(before.length);
    expect(after.filter((l, i) => l !== before[i])).toHaveLength(1);
    await waitFor(() => expect(titles.at(-1)).toBe("● mes.gembarq - Gembarq Studio"));

    // Invalid expressions are refused by the engine and shown inline.
    await fireEvent.input(input, { target: { value: '"unterminated' } });
    await fireEvent.keyDown(input, { key: "Enter" });
    expect(await screen.findByRole("alert")).toBeTruthy();

    // Save writes the file; the title loses its dirty marker.
    expect(await api.save()).toBe(true);
    expect(host.files.get("mes.gembarq")).toBe(api.store!.text);
    await waitFor(() => expect(titles.at(-1)).toBe("mes.gembarq - Gembarq Studio"));
  });

  it("adds a global field with writable_by", async () => {
    const host = new MemoryStudioHost({ "mes.gembarq": src }, "mes.gembarq");
    const { api } = await mount(host);
    await screen.findByRole("tree");
    await addGlobalField();
    await fireEvent.input(screen.getByLabelText("Field name"), { target: { value: "shift_no" } });
    // Picking a type fills a matching starting value (A-32).
    await fireEvent.change(screen.getByLabelText("Field type"), { target: { value: "Int" } });
    await waitFor(() => expect((screen.getByLabelText("Initial value") as HTMLInputElement).value).toBe("0"));
    await fireEvent.click(screen.getByLabelText("Only some can change it"));
    await fireEvent.click(screen.getByLabelText("Login"));
    await fireEvent.click(screen.getByRole("button", { name: "Add field" }));
    await waitFor(() => expect(api.store?.text).toMatch(/shift_no: Int = 0 writable_by \[Login\]/));
  });

  it("offers the app's enums as field types and makes them optional", async () => {
    const host = new MemoryStudioHost({ "mes.gembarq": src }, "mes.gembarq");
    const { api } = await mount(host);
    await screen.findByRole("tree");
    await addGlobalField();
    await fireEvent.input(screen.getByLabelText("Field name"), { target: { value: "last_phase" } });
    await fireEvent.change(screen.getByLabelText("Field type"), { target: { value: "Phase" } });
    await waitFor(() => expect((screen.getByLabelText("Initial value") as HTMLInputElement).value).toMatch(/^Phase\.\w+$/));
    await fireEvent.click(screen.getByLabelText("Can be empty"));
    await waitFor(() => expect((screen.getByLabelText("Initial value") as HTMLInputElement).value).toBe("none"));
    await fireEvent.click(screen.getByRole("button", { name: "Add field" }));
    await waitFor(() => expect(api.store?.text).toMatch(/last_phase: Phase\? = none/));
  });

  it("reloads external changes when clean and asks when dirty", async () => {
    const host = new MemoryStudioHost({ "mes.gembarq": src }, "mes.gembarq");
    const { api } = await mount(host);
    await screen.findByRole("tree");
    host.externalWrite("mes.gembarq", "// from git\n" + src);
    await waitFor(() => expect(api.store?.text).toBe("// from git\n" + src));
    await waitFor(() => expect(api.store?.dirty).toBe(false));

    api.store!.editorChange([{ from: 0, to: 0, insert: "// mine\n" }]);
    host.externalWrite("mes.gembarq", src);
    expect(await screen.findByText(/changed on disk\./)).toBeTruthy();
    // Saving now would overwrite the newer disk file: refused as a conflict.
    expect(await api.save()).toBe(false);
    await fireEvent.click(screen.getByRole("button", { name: "Keep mine" }));
    expect(await api.save()).toBe(true);
    expect(host.files.get("mes.gembarq")).toBe("// mine\n// from git\n" + src);
  });

  it("asks Save / Don't save / Cancel before leaving unsaved changes (A-32)", async () => {
    const host = new MemoryStudioHost({ "mes.gembarq": src, "other.gembarq": src }, "mes.gembarq");
    host.nextDialogPath = "other.gembarq";
    const { api } = await mount(host);
    await screen.findByRole("tree");
    api.store!.editorChange([{ from: 0, to: 0, insert: "// mine\n" }]);
    await waitFor(() => expect(api.store?.dirty).toBe(true));

    // Cancel keeps the document and its changes.
    await fileOpen();
    const ask = await screen.findByRole("alertdialog", { name: "Save changes to mes.gembarq?" });
    await fireEvent.click(within(ask).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(api.file?.name).toBe("mes.gembarq");
    expect(api.store?.dirty).toBe(true);

    // Escape cancels the close question too.
    const closing = api.confirmClose();
    await fireEvent.keyDown(await screen.findByRole("alertdialog"), { key: "Escape" });
    expect(await closing).toBe(false);

    // Save writes the file, then opens the next one.
    await fileOpen();
    await fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(api.file?.name).toBe("other.gembarq"));
    expect(host.files.get("mes.gembarq")).toBe("// mine\n" + src);

    // Nothing unsaved: no question.
    expect(await api.confirmClose()).toBe(true);
  });

  describe("the made-up servers are part of the app (A-73)", () => {
    const mocks = readRepoFile("examples/mes_station_rest.mocks.json");
    const tests = JSON.stringify({ tests: [{ name: "Sign in", scenario: "happy_path", steps: [{ scenario: "happy_path" }] }] });
    const files = (): Record<string, string> => ({ "mes.gembarq": src, "mes.mocks.json": mocks, "mes.tests.json": tests, "other.gembarq": src });
    const onDisk = (host: MemoryStudioHost, name = "mes.mocks.json") => JSON.parse(host.files.get(name)!) as { scenarios: Record<string, unknown> };

    async function servers() {
      await fireEvent.click(await screen.findByRole("tab", { name: "Preview" }));
      await fireEvent.click(await screen.findByRole("tab", { name: "Servers" }));
      const panel = within(await screen.findByRole("region", { name: "Servers" }));
      await waitFor(() => expect((panel.getByLabelText("Scenario in use") as HTMLSelectElement).disabled).toBe(false));
      return panel;
    }
    async function rename(panel: Awaited<ReturnType<typeof servers>>, to: string) {
      await fireEvent.click(panel.getByRole("button", { name: "Rename the scenario" }));
      const field = panel.getByLabelText("Name of the scenario");
      await fireEvent.input(field, { target: { value: to } });
      await fireEvent.keyDown(field, { key: "Enter" });
    }

    it("asks before they are lost, and saves them with the app; the tests follow a new name", async () => {
      const host = new MemoryStudioHost(files(), "mes.gembarq");
      host.nextDialogPath = "other.gembarq";
      const { api, titles } = await mount(host);
      await rename(await servers(), "good day");
      await waitFor(() => expect(titles.at(-1)).toMatch(/^● /));
      expect(api.store!.dirty).toBe(false);
      await fileOpen();
      await fireEvent.click(within(await screen.findByRole("alertdialog", { name: "Save changes to mes.gembarq?" })).getByRole("button", { name: "Save changes" }));
      await waitFor(() => expect(api.file?.name).toBe("other.gembarq"));
      expect(Object.keys(onDisk(host).scenarios)).toContain("good day");
      expect(JSON.parse(host.files.get("mes.tests.json")!)).toMatchObject({ tests: [{ scenario: "good day", steps: [{ scenario: "good day" }] }] });
      expect(await api.confirmClose()).toBe(true);
    });

    it("does not write over what somebody else saved", async () => {
      const host = new MemoryStudioHost(files(), "mes.gembarq");
      await mount(host);
      const panel = await servers();
      await rename(panel, "mine");
      const theirs = JSON.stringify({ scenarios: { theirs: {} } });
      host.files.set("mes.mocks.json", theirs);
      await fireEvent.click(panel.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(panel.getByRole("button", { name: "Load it" })).toBeTruthy());
      expect(host.files.get("mes.mocks.json")).toBe(theirs);
      // Theirs, and with undo mine again.
      await fireEvent.click(panel.getByRole("button", { name: "Load it" }));
      await waitFor(() => expect((panel.getByLabelText("Scenario in use") as HTMLSelectElement).value).toBe("theirs"));
      await fireEvent.click(panel.getByRole("button", { name: "Undo in the servers" }));
      await fireEvent.click(panel.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(Object.keys(onDisk(host).scenarios)).toContain("mine"));
    });

    it("says that broken text was not saved, and shows it", async () => {
      const host = new MemoryStudioHost(files(), "mes.gembarq");
      const { api } = await mount(host);
      const panel = await servers();
      await fireEvent.click(panel.getByRole("button", { name: "As text" }));
      await fireEvent.input(panel.getByLabelText("Scenario file"), { target: { value: "{ half" } });
      const closing = api.confirmClose();
      await fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save changes" }));
      expect(await closing).toBe(false);
      expect(host.files.get("mes.mocks.json")).toBe(mocks);
      expect(screen.getByText("mes.mocks.json was not saved: it has errors.")).toBeTruthy();
    });

    it("go along when the app is saved under another name", async () => {
      const host = new MemoryStudioHost(files(), "mes.gembarq");
      const { api } = await mount(host);
      await rename(await servers(), "copy");
      host.nextDialogPath = "line2.gembarq";
      await fireEvent.click(screen.getByRole("button", { name: "File" }));
      await fireEvent.click(await screen.findByRole("menuitem", { name: /^Save as/i }));
      await waitFor(() => expect(api.file?.name).toBe("line2.gembarq"));
      await waitFor(() => expect(Object.keys(onDisk(host, "line2.mocks.json").scenarios)).toContain("copy"));
      expect(host.files.has("line2.tests.json")).toBe(true);
      expect(host.files.get("mes.mocks.json")).toBe(mocks);
    });

    it("come back after Studio closed without saving", async () => {
      const servers2 = JSON.stringify({ scenarios: { kept: {} } });
      saveDraft({ path: "mes.gembarq", name: "mes.gembarq", text: src, baseText: src, servers: servers2, at: Date.now() });
      await mount(new MemoryStudioHost(files(), "mes.gembarq"));
      await fireEvent.click(await screen.findByRole("button", { name: /^Restore/ }));
      const panel = await servers();
      await waitFor(() => expect((panel.getByLabelText("Scenario in use") as HTMLSelectElement).value).toBe("kept"));
      expect((panel.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false);
    });
  });

  it("shows the read-only banner while the text has syntax errors", async () => {
    const host = new MemoryStudioHost({ "mes.gembarq": src + "\nstation {{\n" }, "mes.gembarq");
    await mount(host);
    expect(await screen.findByText(/Text has errors/)).toBeTruthy();
    await fireEvent.keyDown(window, { key: "b", ctrlKey: true, altKey: true });
    expect(await screen.findByText("Read-only: the text has errors.")).toBeTruthy();
    const inspector = screen.getByRole("complementary", { name: "Inspector" });
    expect((within(inspector).getByRole("button", { name: "Add an app value" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("hides and resizes panels from the keyboard and remembers the layout", async () => {
    const host = new MemoryStudioHost({ "mes.gembarq": src }, "mes.gembarq");
    await mount(host);
    const tree = await screen.findByRole("tree");
    const left = tree.closest(".side") as HTMLElement;
    const inspector = screen.getByRole("complementary", { name: "Inspector", hidden: true }).closest(".side") as HTMLElement;
    const text = screen.getByLabelText("Text view");
    const codeBelow = screen.getByRole("button", { name: "Code below" });
    expect(left.hidden).toBe(false);
    // First run: the Inspector waits until something is picked (A-39), and the code panel
    // starts closed (A-32).
    expect(inspector.hidden).toBe(true);
    expect((text.closest(".bottom-panel") as HTMLElement).hidden).toBe(true);
    expect(codeBelow.getAttribute("aria-pressed")).toBe("false");

    await fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    await waitFor(() => expect(left.hidden).toBe(true));
    await fireEvent.keyDown(window, { key: "b", ctrlKey: true, altKey: true });
    await waitFor(() => expect(inspector.hidden).toBe(false));
    await fireEvent.keyDown(window, { key: "b", ctrlKey: true, altKey: true });
    await waitFor(() => expect(inspector.hidden).toBe(true));
    await fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    await waitFor(() => expect((text.closest(".bottom-panel") as HTMLElement).hidden).toBe(false));
    expect(codeBelow.getAttribute("aria-pressed")).toBe("true");
    await fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    await waitFor(() => expect((text.closest(".bottom-panel") as HTMLElement).hidden).toBe(true));
    expect(codeBelow.getAttribute("aria-pressed")).toBe("false");

    // Arrow keys on the outline's edge resize it.
    await fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    const handle = screen.getByRole("separator", { name: "Resize outline" });
    await fireEvent.keyDown(handle, { key: "ArrowRight" });
    await waitFor(() => expect(handle.getAttribute("aria-valuenow")).toBe("256"));

    const saved = JSON.parse(localStorage.getItem("gembarq.studio.layout.v2") ?? "{}");
    expect(saved).toMatchObject({ leftOpen: true, rightOpen: false, bottomOpen: false, leftWidth: 256 });
  });

  it("shows problems in the bottom panel from the status bar", async () => {
    const host = new MemoryStudioHost({ "mes.gembarq": src + "\nstation {{\n" }, "mes.gembarq");
    await mount(host);
    await screen.findByText(/Text has errors/);
    const status = screen.getByRole("button", { name: /^Problems: [1-9]\d* errors?,/ });
    expect(screen.queryByRole("region", { name: "Problems" })).toBeNull();
    await fireEvent.click(status);
    expect((await screen.findByRole("region", { name: "Problems" })).textContent).toContain("syntax");
    expect(screen.getByLabelText("Text view").hidden).toBe(true);
    await fireEvent.click(screen.getByRole("button", { name: "Code below" }));
    await waitFor(() => expect(screen.getByLabelText("Text view").hidden).toBe(false));
  });

  it("opens the Inspector when something is picked and keeps it until closed (A-39)", async () => {
    const host = new MemoryStudioHost({ "mes.gembarq": src }, "mes.gembarq");
    await mount(host);
    await screen.findByRole("tree");
    const side = screen.getByRole("complementary", { name: "Inspector", hidden: true }).closest(".side") as HTMLElement;
    expect(side.hidden).toBe(true);
    await fireEvent.click(screen.getByRole("button", { name: "Button #sign_in" }));
    await waitFor(() => expect(side.hidden).toBe(false));
    expect(within(side).getByRole("heading", { level: 3 }).textContent).toContain("Button");
    // It stays open while picking other things, and closes from its header.
    await fireEvent.click(screen.getByRole("button", { name: "Text box #badge" }));
    expect(side.hidden).toBe(false);
    await fireEvent.click(screen.getByRole("button", { name: "Hide inspector" }));
    await waitFor(() => expect(side.hidden).toBe(true));
  });

  it("adds a behavior to a station from the outline's + button (A-39)", async () => {
    const host = new MemoryStudioHost({ "mes.gembarq": src }, "mes.gembarq");
    const { api } = await mount(host);
    await screen.findByRole("tree");
    await fireEvent.click(screen.getByRole("button", { name: "Add a device or timer to ShopFloor" }));
    expect((await screen.findByRole("heading", { level: 3, name: "New device or timer" })).textContent).toBe("New device or timer");
    const kind = screen.getByLabelText("Behavior kind") as HTMLSelectElement;
    await fireEvent.change(kind, { target: { value: "Timer" } });
    await fireEvent.input(screen.getByLabelText("Behavior name"), { target: { value: "blink" } });
    await fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(api.store?.text).toMatch(/station ShopFloor[\s\S]*Timer blink/));
  });

  it("has Code as a place of its own and comes back as it was (A-39)", async () => {
    const host = new MemoryStudioHost({ "mes.gembarq": src }, "mes.gembarq");
    await mount(host);
    await screen.findByRole("tree");
    const text = screen.getByLabelText("Text view");
    const places = within(screen.getByRole("tablist", { name: "Places" }));
    await fireEvent.click(places.getByRole("tab", { name: "Code" }));
    await waitFor(() => expect(text.hidden).toBe(false));
    expect(places.getByRole("tab", { name: "Code" }).getAttribute("aria-selected")).toBe("true");
    expect(places.getByRole("tab", { name: "Layout" }).getAttribute("aria-selected")).toBe("false");
    expect(screen.queryByRole("button", { name: "Code below" })).toBeNull();
    // Back to Layout: the code was not showing below before, so it goes away.
    await fireEvent.click(places.getByRole("tab", { name: "Layout" }));
    await waitFor(() => expect((text.closest(".bottom-panel") as HTMLElement).hidden).toBe(true));
    expect(screen.getByRole("region", { name: "Layout Canvas" })).toBeTruthy();
  });

  it("shows the widget list in the left column on Layout (A-39)", async () => {
    const host = new MemoryStudioHost({ "mes.gembarq": src }, "mes.gembarq");
    await mount(host);
    await screen.findByRole("tree");
    await fireEvent.click(screen.getByRole("button", { name: "Widgets" }));
    expect(await screen.findByRole("navigation", { name: "Widgets" })).toBeTruthy();
    expect(screen.queryByRole("tree")).toBeNull();
    await fireEvent.click(screen.getByRole("tab", { name: "Outline" }));
    expect(await screen.findByRole("tree")).toBeTruthy();
  });
});
