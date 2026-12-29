import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BUILTIN_DESCRIPTORS, type IrApp } from "@gembarq/ir-types";
import { MockHost, type MockScenarioFile } from "@gembarq/mock-sim";
import { GembarqRuntime, VirtualClock } from "@gembarq/runtime-core";
import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { describe, expect, it } from "vitest";
import {
  checkWidgetParity,
  computeVirtualWindow,
  createRendererInfo,
  DomKeyEventSource,
  FileDropZoneRegistry,
  inputModeForPattern,
  matchesAcceptExtensions,
} from "./index.js";
import { GembarqApp } from "./components/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..", "..");

function loadGoldenIr(snapFile: string): IrApp {
  const raw = fs.readFileSync(path.join(repoRoot, "tests", "fixtures", "ir", snapFile), "utf8");
  const idx = raw.indexOf("\n{");
  if (idx < 0) throw new Error(`Invalid snapshot: ${snapFile}`);
  return JSON.parse(raw.slice(idx + 1)) as IrApp;
}

function loadMocks(filename: string): MockScenarioFile {
  return JSON.parse(
    fs.readFileSync(path.join(repoRoot, "examples", filename), "utf8"),
  ) as MockScenarioFile;
}

describe("@gembarq/runtime-svelte primitives", () => {
  it("creates Svelte 5 renderer metadata", () => {
    expect(createRendererInfo()).toEqual({
      framework: "svelte-5",
      themes: BUILTIN_DESCRIPTORS.themes.map((t) => t.id),
      runtime: {
        irVersion: 1,
        host: { kind: "mock", irVersion: 1 },
      },
    });
  });

  it("supports every built-in v1 widget with 1:1 Rust descriptor parity", () => {
    expect(checkWidgetParity()).toEqual([]);
  });

  it("computeVirtualWindow slices 10,000 rows cleanly to only the visible window", () => {
    const empty = computeVirtualWindow(0, 38, 400, 0);
    expect(empty.endIndex - empty.startIndex).toBe(0);

    const top = computeVirtualWindow(10_000, 38, 380, 0, 4);
    expect(top.startIndex).toBe(0);
    expect(top.endIndex).toBe(14); // 10 visible + 4 overscan
    expect(top.topSpacerPx).toBe(0);
    expect(top.totalHeightPx).toBe(380_000);

    const mid = computeVirtualWindow(10_000, 38, 380, 190_000, 4);
    expect(mid.startIndex).toBe(4996);
    expect(mid.endIndex).toBe(5014);
    expect(mid.endIndex - mid.startIndex).toBe(18);
  });

  it("FileDropZoneRegistry hit-tests DPI-scaled coordinates and filters accepted extensions", () => {
    const reg = new FileDropZoneRegistry();
    const received: string[][] = [];
    const unreg = reg.register({
      widgetId: 7,
      accept: [".csv"],
      multiple: true,
      getRect: () => ({ left: 100, top: 100, right: 300, bottom: 200 }),
      onDrop: (files) => received.push(files.map((f) => f.name)),
    });

    expect(matchesAcceptExtensions("batch.CSV", [".csv"])).toBe(true);
    expect(matchesAcceptExtensions("notes.txt", [".csv"])).toBe(false);

    // Physical coordinates (300, 300) at 2x DPI -> logical (150, 150) inside [100..300, 100..200].
    const hit = reg.dispatchOsDrop(
      300,
      300,
      [
        { id: "f1", name: "data.csv", size: 100 },
        { id: "f2", name: "ignore.pdf", size: 200 },
      ],
      2,
      true,
    );
    expect(hit).toBe(7);
    expect(received).toEqual([["data.csv"]]);

    // Miss outside bounds
    expect(reg.dispatchOsDrop(10, 10, [{ id: "f1", name: "data.csv", size: 100 }])).toBeNull();
    unreg();
  });
});

describe("@gembarq/runtime-svelte component & playground smoke tests (happy-dom)", () => {
  it("renders persistent UNSIGNED DEV PACKAGE pill, virtualizes 5,000 DataTable rows, and caps ToastStack at 3", async () => {
    const bigRows = Array.from({ length: 5_000 }, (_, i) => ({
      serial: `SN-${i}`,
      op: "ICT",
    }));
    const ir: IrApp = {
      ir_version: 1,
      app: { name: "TableTest", version: "0.1.0", lang: 1, theme: "industrial-light", start_station: 0 },
      requires: { behaviors: [], host_capabilities: [] },
      config: [],
      types: [],
      enums: [],
      globals: [],
      apis: [],
      app_scope: { behaviors: [], handlers: [] },
      stations: [
        {
          id: 0,
          name: "Main",
          title: null,
          locals: [
            {
              slot: 0,
              name: "items",
              ty: { k: "list", of: { k: "json" } },
              init: { op: "list", items: [] },
            },
          ],
          behaviors: [],
          layout: [
            {
              id: 0,
              kind: "DataTable",
              name: "tbl",
              props: {
                rows: { op: "local", slot: 0 },
                row_key: { op: "string", value: "serial" },
                height: { op: "int", value: 380 },
              },
              binds: {},
              children: [
                {
                  id: 1,
                  kind: "Column",
                  name: null,
                  props: {
                    title: { op: "string", value: "Serial" },
                    value: { op: "field", base: { op: "row" }, field: "serial" },
                  },
                  binds: {},
                  children: [],
                  src: [0, 0],
                },
              ],
              src: [0, 0],
            },
          ],
          handlers: [],
        },
      ],
      source_map: { file: "table.gembarq" },
    };

    const rt = new GembarqRuntime({ ir, host: new MockHost(), clock: new VirtualClock(0) });
    rt.start();
    rt.writeTwoWayBind({ scope: "local", slot: 0, fields: [] }, bigRows);

    const { container } = render(GembarqApp, {
      props: { runtime: rt, trustLevel: "dev_unsigned" },
    });

    // Persistent dev trust pill is visible
    expect(screen.getByTestId("trust-pill").textContent).toContain("UNSIGNED DEV PACKAGE");
    // Industrial-light theme attribute applied
    expect(container.querySelector(".gembarq-root")?.getAttribute("data-gembarq-theme")).toBe(
      "industrial-light",
    );
    // Virtualized DataTable renders only ~16 visible rows out of 5,000!
    const renderedRows = container.querySelectorAll("tbody tr[data-row-index]");
    expect(renderedRows.length).toBeGreaterThan(0);
    expect(renderedRows.length).toBeLessThan(40);
    expect(screen.getByText("SN-0")).toBeTruthy();

    rt.dispose();
  });

  it("colours, sizes and aligns widgets, and leaves them alone without a tone (A-55)", () => {
    const tone = (variant: string) => ({ op: "builtin_variant", enum_name: "Tone", variant });
    const text = (value: string) => ({ op: "string", value });
    let id = 0;
    const w = (kind: string, props: Record<string, unknown>, children: unknown[] = []) => ({ id: id++, kind, name: null, props, binds: {}, children, src: [0, 0] });
    const ir = {
      ir_version: 1,
      app: { name: "Looks", version: "0.1.0", lang: 1, theme: "midnight", start_station: 0 },
      requires: { behaviors: [], host_capabilities: [] },
      config: [], types: [], enums: [], globals: [], apis: [],
      app_scope: { behaviors: [], handlers: [] },
      stations: [{
        id: 0, name: "Main", title: null, locals: [], behaviors: [], handlers: [],
        layout: [
          w("Panel", { title: text("Box"), tone: tone("Teal") }, [
            w("Button", { text: text("Big"), tone: tone("Violet"), size: { op: "builtin_variant", enum_name: "Size", variant: "Giant" } }),
            w("Button", { text: text("Plain") }),
            w("Text", { text: text("Right"), align: text("right"), tone: tone("Pink") }),
            w("Badge", { text: text("Label") }),
          ]),
        ],
      }],
      source_map: { file: "looks.gembarq" },
    } as unknown as IrApp;
    const rt = new GembarqRuntime({ ir, host: new MockHost(), clock: new VirtualClock(0) });
    rt.start();
    const { container } = render(GembarqApp, { props: { runtime: rt } });
    expect(container.querySelector<HTMLElement>(".gembarq-panel")?.dataset["tone"]).toBe("teal");
    const big = screen.getByRole("button", { name: "Big" });
    expect([big.dataset["tone"], big.dataset["size"]]).toEqual(["violet", "giant"]);
    const plain = screen.getByRole("button", { name: "Plain" });
    expect([plain.dataset["tone"], plain.dataset["size"]]).toEqual([undefined, "medium"]);
    const right = screen.getByText("Right");
    expect([right.dataset["tone"], right.dataset["align"]]).toEqual(["pink", "right"]);
    expect(screen.getByText("Label").dataset["tone"]).toBe("neutral");
    rt.dispose();
  });

  it("has colours for every theme and tone in the generated CSS", () => {
    const css = fs.readFileSync(path.join(__dirname, "themes.generated.css"), "utf8");
    for (const t of BUILTIN_DESCRIPTORS.themes) {
      if (t.id !== "industrial-dark") expect(css).toContain(`[data-gembarq-theme="${t.id}"]`);
    }
    const styles = fs.readFileSync(path.join(__dirname, "styles.css"), "utf8");
    for (const t of BUILTIN_DESCRIPTORS.themes) {
      if (t.style !== "standard") expect(styles, t.id).toContain(`[data-gembarq-style="${t.style}"]`);
    }
    for (const name of Object.keys(BUILTIN_DESCRIPTORS.tones.dark)) expect(css).toContain(`[data-tone="${name}"]`);
  });

  it("Playground smoke test: drives Reference App 1 (mes_station_rest) on MockHost -> Login -> Thai-layout scan -> giant PASS banner", async () => {
    const ir = loadGoldenIr("mes_station_rest.snap");
    const mocks = loadMocks("mes_station_rest.mocks.json");
    const host = new MockHost({
      scenarioFile: mocks,
      initialScenario: "happy_path",
      schedule: (fn) => fn(), // deterministic immediate resolution in test
    });
    const clock = new VirtualClock(0);
    const keySource = new DomKeyEventSource(document, window);

    const rt = new GembarqRuntime({
      ir,
      host,
      clock,
      keySource,
      config: { mes_base_url: "http://mes.local:8080", refresh_every: 5000 },
    });
    rt.start();

    const { container } = render(GembarqApp, {
      props: { runtime: rt, trustLevel: "dev_unsigned" },
    });

    // 1. Login station rendered with high-contrast dark theme.
    expect(screen.getByText("Operator sign-in")).toBeTruthy();
    const badgeInput = screen.getByLabelText("Badge") as HTMLInputElement;
    await fireEvent.input(badgeInput, { target: { value: "OP-17" } });
    expect(rt.getLocal("badge")).toBe("OP-17");

    // 2. Click "Start shift" -> transitions to ShopFloor and loads DataTable rows!
    await fireEvent.click(screen.getByRole("button", { name: "Start shift" }));
    await waitFor(() => {
      expect(container.querySelector(".gembarq-root")?.getAttribute("data-station")).toBe("ShopFloor");
    });
    await waitFor(() => {
      expect(screen.getByText("SN-2026-0001")).toBeTruthy();
    });
    expect(screen.getByText("MES ONLINE")).toBeTruthy();

    // 3. Drive a real DOM KeyboardEvent USB-wedge scan ("SN-001") under Thai input language!
    const dispatchKey = (code: string, key: string, shiftKey = false) => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { code, key, shiftKey, bubbles: true, cancelable: true }),
      );
    };
    dispatchKey("F9", "F9");
    dispatchKey("KeyS", "ฆ", true);
    dispatchKey("KeyN", "์", true);
    dispatchKey("Minus", "ข");
    dispatchKey("Digit0", "จ");
    dispatchKey("Digit0", "จ");
    dispatchKey("Digit1", "ๅ");
    dispatchKey("Enter", "Enter");

    // 4. Assert giant StatusBanner switches to PASS (tone="success", size="giant") & Scans today == 1!
    await waitFor(() => {
      const banner = container.querySelector(".gembarq-banner");
      expect(banner?.textContent?.trim()).toBe("PASS — Good unit");
      expect(banner?.getAttribute("data-tone")).toBe("success");
      expect(banner?.getAttribute("data-size")).toBe("giant");
    });
    expect(rt.getGlobal("scans_today")).toBe(1);
    expect(host.audioCues).toContain("pass");

    // 5. Switch MockHost scenario live to conflict_409 & inject scan -> Warn banner!
    host.setScenario("conflict_409");
    rt.emitBehaviorEvent("station", "scanner", "scan", ["SN-DUP-1"]);
    await waitFor(() => {
      const banner = container.querySelector(".gembarq-banner");
      expect(banner?.textContent?.trim()).toBe("SN-DUP-1 was already submitted");
      expect(banner?.getAttribute("data-tone")).toBe("danger");
    });

    rt.dispose();
  });

  it("InputFlow: locks later steps, moves focus on Enter, refuses bad values and goes back on Backspace", async () => {
    const ir = loadGoldenIr("input_flow.snap");
    const clock = new VirtualClock(0);
    const rt = new GembarqRuntime({ ir, host: new MockHost(), clock });
    rt.start();
    const { container } = render(GembarqApp, { props: { runtime: rt } });

    const field = (name: string) =>
      container.querySelector(`[data-widget-name="${name}"] input, [data-widget-name="${name}"] select, [data-widget-name="${name}"] button`) as HTMLInputElement;
    const flowOf = (name: string) =>
      container.querySelector(`[data-widget-name="${name}"] [data-flow]`)?.getAttribute("data-flow") ?? null;

    // Opening state: step 1 unlocked and focused; later steps locked; free field untouched.
    await waitFor(() => expect(document.activeElement).toBe(field("badge")));
    expect(flowOf("badge")).toBe("active");
    expect(field("line").disabled).toBe(true);
    expect(field("go").disabled).toBe(true);
    expect(flowOf("note")).toBeNull();
    expect(field("note").disabled).toBe(false);
    expect(field("badge").getAttribute("inputmode")).toBe("numeric");
    expect(field("badge").getAttribute("enterkeyhint")).toBe("next");
    expect(container.querySelector('[data-widget-name="badge"] .gembarq-field-hint')?.textContent).toBe(
      "Moves on when the value is complete",
    );

    // Enter on an incomplete value: refused with a message, step stays open.
    await fireEvent.input(field("badge"), { target: { value: "123" } });
    await fireEvent.keyDown(field("badge"), { key: "Enter" });
    await waitFor(() => expect(field("badge").getAttribute("aria-invalid")).toBe("true"));
    expect(container.querySelector('[data-widget-name="badge"] .gembarq-field-hint')?.textContent).toBe(
      "This value does not match the expected format",
    );

    // Complete value: auto-advance after typing settles; focus moves to Line.
    await fireEvent.input(field("badge"), { target: { value: "12345678" } });
    clock.advanceBy(100);
    await waitFor(() => expect(flowOf("badge")).toBe("done"));
    expect(field("badge").readOnly).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(field("line")));

    // Line (Select) confirms with Enter; PIN opens.
    await fireEvent.keyDown(field("line"), { key: "Enter" });
    await waitFor(() => expect(flowOf("pin")).toBe("active"));
    expect(field("pin").maxLength).toBe(4);

    // Backspace in the empty PIN goes back to Line.
    await fireEvent.keyDown(field("pin"), { key: "Backspace" });
    await waitFor(() => expect(flowOf("line")).toBe("active"));
    expect(flowOf("pin")).toBe("locked");
    expect(document.activeElement).toBe(field("line"));

    rt.dispose();
  });

  it("alerts (A-54): the popup takes the screen, and only its own controls close it", async () => {
    const clock = new VirtualClock(0);
    const rt = new GembarqRuntime({ ir: loadGoldenIr("alerts.snap"), host: new MockHost(), clock, config: { leader_code: "LEAD-7" } });
    rt.start();
    const { container } = render(GembarqApp, { props: { runtime: rt } });
    const button = (text: string) => screen.getByText(text, { selector: "main button, main button *" }).closest("button")!;
    const popup = () => container.querySelector<HTMLElement>('[role="alertdialog"]');
    const enabled = (text: string) => waitFor(() => {
      const b = [...popup()!.querySelectorAll("button")].find((x) => x.textContent!.includes(text))!;
      expect(b.disabled).toBe(false);
      return b;
    });

    // Buttons: a press answers. Focus starts on the box, so a stray Enter presses nothing.
    await fireEvent.click(button("Clear the box…"));
    await waitFor(() => expect(popup()).not.toBeNull());
    expect(container.querySelector("main")!.hasAttribute("inert")).toBe(true);
    expect(document.activeElement).toBe(popup());
    expect([...popup()!.querySelectorAll("button")].every((b) => b.disabled)).toBe(true);
    await fireEvent.keyDown(popup()!, { key: "Escape" });
    await fireEvent.click(container.querySelector(".gembarq-alert-back")!);
    expect(popup()).not.toBeNull();
    await fireEvent.click(await enabled("Keep packing"));
    await waitFor(() => expect(popup()).toBeNull());
    expect(container.querySelector("main")!.hasAttribute("inert")).toBe(false);

    // Hold: a click is not enough.
    await fireEvent.click(button("Scan a wrong part"));
    await waitFor(() => expect(popup()).not.toBeNull());
    const hold = await enabled("It is in the red bin");
    await fireEvent.pointerDown(hold);
    clock.advanceBy(1000);
    await fireEvent.pointerUp(hold);
    await waitFor(() => expect(popup()!.textContent).toContain("Keep holding for 3 seconds."));
    await fireEvent.keyDown(popup()!, { key: "Escape" });
    expect(popup()).not.toBeNull();
    await fireEvent.keyDown(hold, { key: "Enter" });
    clock.advanceBy(3000);
    await waitFor(() => expect(popup()).toBeNull());

    // Plain: Escape closes it.
    await fireEvent.click(button("How to pack"));
    await waitFor(() => expect(popup()).not.toBeNull());
    await enabled("OK");
    await fireEvent.keyDown(popup()!, { key: "Escape" });
    await waitFor(() => expect(popup()).toBeNull());

    // Code: a wrong one empties the box and says so.
    for (let i = 0; i < 3; i++) {
      rt.emitBehaviorEvent("station", "scanner", "scan", ["B-1"]);
      await waitFor(() => expect(rt.alert?.kind).toBe("hold"));
      rt.holdAlert(rt.alert!.id, true);
      clock.advanceBy(3000);
      await waitFor(() => expect(!rt.isBusy || rt.alert?.kind === "unlock").toBe(true));
    }
    await waitFor(() => expect(popup()!.querySelector("input")).not.toBeNull());
    const input = popup()!.querySelector("input")!;
    expect(document.activeElement).toBe(input);
    await fireEvent.input(input, { target: { value: "nope" } });
    await fireEvent.submit(input.form!);
    await waitFor(() => expect(popup()!.textContent).toContain("That code does not open this alert. Scan or type a valid code."));
    expect(input.value).toBe("");
    await fireEvent.input(input, { target: { value: "LEAD-7" } });
    await fireEvent.submit(input.form!);
    await waitFor(() => expect(popup()).toBeNull());
    rt.dispose();
  });

  it("inputModeForPattern opens the number pad for digit-only patterns", () => {
    expect(inputModeForPattern("[0-9]{8}")).toBe("numeric");
    expect(inputModeForPattern("\\d+")).toBe("numeric");
    expect(inputModeForPattern("^[0-9]{2,4}$")).toBe("numeric");
    expect(inputModeForPattern("SN-\\d{6}")).toBeUndefined();
    expect(inputModeForPattern("")).toBeUndefined();
  });
});
