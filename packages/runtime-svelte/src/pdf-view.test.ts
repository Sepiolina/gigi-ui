import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { IrApp } from "@gembarq/ir-types";
import { FakeHost } from "@gembarq/host-bridge";
import { GembarqRuntime, makeFileValue } from "@gembarq/runtime-core";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GembarqApp } from "./components/index.js";
import { assetPath, documentSource, sourceKey } from "./pdf/source.js";
import type { PdfBytes, PdfViewEvents } from "./pdf/viewer.js";

// Amendment A-56. pdf.js needs a real browser, so the page drawing is checked by Playwright
// (`apps/studio-tauri/e2e/pdf.spec.ts`); here a stand-in plays its part.
const views: FakeView[] = [];
class FakeView {
  page = 1;
  pages = 4;
  opened: { size: number; first: number; fit: string; head: string }[] = [];
  calls: string[] = [];
  constructor(
    _box: unknown,
    _sheet: unknown,
    readonly on: PdfViewEvents,
  ) {
    views.push(this);
  }
  async open(bytes: PdfBytes, first: number, fit: "width" | "page" | "auto"): Promise<void> {
    const head = new TextDecoder().decode(await bytes.read(0, 5));
    this.opened.push({ size: bytes.size, first, fit, head });
    this.page = first;
    this.on.scale(1, fit === "page" ? "page" : "width");
    this.on.opened(this.pages);
  }
  close(): Promise<void> {
    this.calls.push("close");
    return Promise.resolve();
  }
  destroy(): void {
    this.calls.push("destroy");
  }
  goTo(n: number): void {
    this.page = Math.min(Math.max(1, n), this.pages);
    this.on.page(this.page);
  }
  zoomStep(d: number): void {
    this.calls.push(`zoom ${d}`);
  }
  setFit(f: "width" | "page"): void {
    this.calls.push(`fit ${f}`);
  }
  resetFit(): void {
    this.calls.push("start fit");
  }
  realSize(): void {
    this.calls.push("real");
  }
  rotate(): void {
    this.calls.push("rotate");
  }
  find(q: string, dir = "first"): void {
    this.calls.push(`find ${q} ${dir}`);
    this.on.found({ current: 1, total: 2, searching: false });
  }
  endFind(): void {
    this.calls.push("endFind");
  }
}
vi.mock("./pdf/viewer.js", () => ({ PdfDocumentView: FakeView }));

function appIr(): IrApp {
  const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../tests/fixtures/ir/work_instructions.snap");
  const raw = fs.readFileSync(file, "utf8");
  return JSON.parse(raw.slice(raw.indexOf("\n{") + 1)) as IrApp;
}

const PDF = new TextEncoder().encode("%PDF-1.7 made up");
let runtime: GembarqRuntime;
let host: FakeHost;

async function start(): Promise<FakeView> {
  host = new FakeHost();
  host.setDocument("asset:wi/A-100.pdf", PDF);
  host.setDocument("asset:wi/B-200.pdf", PDF);
  runtime = new GembarqRuntime({ ir: appIr(), host });
  runtime.start();
  render(GembarqApp, { props: { runtime } });
  await waitFor(() => expect(phase()).toBe("open"));
  return views[0]!;
}
const phase = (): string | null => document.querySelector(".gembarq-pdf")?.getAttribute("data-phase") ?? null;
const local = (name: string): unknown => runtime.getLocal(name);

beforeEach(() => {
  views.length = 0;
});
afterEach(() => {
  cleanup();
  runtime?.dispose();
});

describe("which document a PdfView shows (A-56)", () => {
  it("reads names the way authors write them and refuses anything outside the app", () => {
    expect(assetPath("wi/a.pdf")).toBe("wi/a.pdf");
    expect(assetPath("./assets/wi\\a.pdf")).toBe("wi/a.pdf");
    for (const bad of ["../a.pdf", "/etc/a.pdf", "http://x/a.pdf", "file:///a.pdf", "C:\\a.pdf", "a//b.pdf"]) expect(assetPath(bad), bad).toBeNull();
  });

  it("prefers a file over a name", () => {
    const file = makeFileValue({ id: "f1", name: "a.pdf", size: 3 });
    expect(documentSource(file, "b.pdf")).toEqual({ kind: "file", fileId: "f1" });
    expect(documentSource(undefined, "b.pdf")).toEqual({ kind: "asset", path: "b.pdf" });
    expect(documentSource(undefined, " ")).toBeNull();
    expect(sourceKey(documentSource(undefined, "http://x"))).toBe("bad:http://x");
  });
});

describe("PdfView (A-56)", () => {
  it("opens the document of the app and tells the app how many pages it has", async () => {
    const v = await start();
    expect(v.opened).toEqual([{ size: PDF.length, first: 1, fit: "auto", head: "%PDF-" }]);
    expect(local("pages")).toBe(4);
    expect(screen.getByText("of 4")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Previous page" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("keeps the page in step both ways", async () => {
    const v = await start();
    await fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(local("page")).toBe(2);
    // The app turns the page (the F8 event).
    v.on.page(3);
    await waitFor(() => expect(local("page")).toBe(3));
    expect(local("seen_all")).toBe(false);
    v.goTo(4);
    await waitFor(() => expect(local("seen_all")).toBe(true));
    // Starting the job goes back to page 1 without the operator touching the viewer.
    await waitFor(() => expect((screen.getByRole("button", { name: "Start the job" }) as HTMLButtonElement).disabled).toBe(false));
    await fireEvent.click(screen.getByRole("button", { name: "Start the job" }));
    await waitFor(() => expect(v.page).toBe(1));
    expect(local("page")).toBe(1);
  });

  it("starts another document on page 1", async () => {
    const v = await start();
    v.goTo(3);
    await waitFor(() => expect(local("page")).toBe(3));
    await fireEvent.click(screen.getByRole("button", { name: "B-200 Tablet stand" }));
    await waitFor(() => expect(v.opened).toHaveLength(2));
    expect(v.opened[1]!.first).toBe(1);
    await waitFor(() => expect(local("page")).toBe(1));
    expect(local("seen_all")).toBe(false);
  });

  it("says when there is no such document, and the app hears of it", async () => {
    const v = await start();
    host.setDocument("asset:wi/B-200.pdf", null);
    await fireEvent.click(screen.getByRole("button", { name: "B-200 Tablet stand" }));
    await waitFor(() => expect(phase()).toBe("failed"));
    expect(screen.getByRole("alert").textContent).toContain("This app has no document called “wi/B-200.pdf”.");
    expect(local("problem")).toBe("No instruction for B-200");
    expect(v.calls).toContain("close");
  });

  it("zooms, fits, turns and searches from the bar and the keyboard", async () => {
    const v = await start();
    for (const name of ["Zoom in", "Zoom out", "Show the whole page", "Turn the page a quarter"]) await fireEvent.click(screen.getByRole("button", { name }));
    const box = document.querySelector(".gembarq-pdf-box")!;
    await fireEvent.keyDown(box, { key: "+", ctrlKey: true });
    await fireEvent.keyDown(box, { key: "0", ctrlKey: true });
    expect(v.calls).toEqual(["zoom 1", "zoom -1", "fit page", "rotate", "zoom 1", "start fit"]);
    await fireEvent.keyDown(box, { key: "f", ctrlKey: true });
    const find = screen.getByRole("textbox", { name: "Find in this document" });
    await fireEvent.input(find, { target: { value: "hinge" } });
    expect(screen.getByText("1 of 2")).toBeTruthy();
    await fireEvent.keyDown(find, { key: "Enter", shiftKey: true });
    await fireEvent.keyDown(find, { key: "Escape" });
    expect(v.calls.slice(6)).toEqual(["find hinge first", "find hinge previous", "endFind"]);
    expect(screen.queryByRole("textbox", { name: "Find in this document" })).toBeNull();
  });

  it("closes the document when the screen goes away", async () => {
    const v = await start();
    cleanup();
    expect(v.calls.at(-1)).toBe("destroy");
  });
});
