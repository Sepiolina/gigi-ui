import { expect, test, type Page } from "@playwright/test";
import { atRest } from "./bars.js";

/** The app's look, widget colours, Studio's palette and the window frame (A-55). */
const text = (page: Page): Promise<string> => page.evaluate(() => window.__gembarqStudio?.store?.text ?? "");
const cssVar = (page: Page, sel: string, name: string): Promise<string> =>
  page.locator(sel).first().evaluate((el, n) => getComputedStyle(el).getPropertyValue(n).trim(), name);
const calls = (page: Page): Promise<string[]> => page.evaluate(() => (window as never as { __gembarqFrame: { calls: string[] } }).__gembarqFrame.calls);
const setWindow = (page: Page, s: object): Promise<void> =>
  page.evaluate((v) => (window as never as { __gembarqFrame: { set: (x: object) => void } }).__gembarqFrame.set(v), s);

async function open(page: Page, query: string): Promise<void> {
  await page.goto(`/?${query}`);
  await expect(page.locator(".frame .gembarq-root")).toBeVisible();
}

const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2 });

async function shot(page: Page, name: string): Promise<void> {
  if (!shots) return;
  await atRest(page);
  await page.screenshot({ path: `${shots}/${name}.png` });
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
});

test("pick a look for the app, and a colour for a widget", async ({ page }) => {
  await open(page, "example=mes_station_rest&window=windows");
  await page.getByRole("button", { name: "Look", exact: true }).click();
  await expect(page.getByRole("radio", { name: "Steel dark" })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("radio", { name: "Midnight" }).click();
  await expect(page.locator(".frame .gembarq-root")).toHaveAttribute("data-gembarq-theme", "midnight");
  expect(await text(page)).toContain('theme = "midnight"');
  expect(await cssVar(page, ".frame .gembarq-root", "--gembarq-bg")).toBe("#0b1026");
  await shot(page, "1-look-of-the-app");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("radio", { name: "Midnight" })).toBeHidden();

  // The quick bar on a picked button.
  await page.locator(".frame").getByText("Start shift").click();
  await page.getByRole("toolbar", { name: /Change this button/ }).getByRole("button", { name: "Colour" }).click();
  await shot(page, "2-colour-of-a-button");
  await page.locator(".tone-panel").getByRole("radio", { name: "Teal" }).click();
  await expect(page.locator('.frame .gembarq-btn[data-tone="teal"]')).toHaveText("Start shift");
  expect(await text(page)).toContain("tone: Tone.Teal");

  // The standard look leaves no line behind, and undo brings the other one back.
  await page.getByRole("button", { name: "Look", exact: true }).click();
  await page.getByRole("radio", { name: "Steel dark" }).click();
  await expect(page.locator(".frame .gembarq-root")).not.toHaveAttribute("data-gembarq-theme", "midnight");
  expect(await text(page)).not.toContain("theme =");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".frame .gembarq-root")).toHaveAttribute("data-gembarq-theme", "midnight");
});

test("retro, minimalist and signs change the shapes, not only the colours", async ({ page }) => {
  await open(page, "example=torque_log");
  const look = (sel: string, name: string): Promise<string> => cssVar(page, `.frame ${sel}`, name);
  await page.getByRole("button", { name: "Look", exact: true }).click();
  const pick = async (label: string, id: string, style: string): Promise<void> => {
    await page.getByRole("radio", { name: label, exact: true }).click();
    await expect(page.locator(`.frame .gembarq-root[data-gembarq-theme="${id}"]`)).toHaveAttribute("data-gembarq-style", style);
    await shot(page, `look-${id}`);
  };

  await pick("Retro desktop", "retro-grey", "retro");
  // A raised button: light above, dark below.
  expect(await look(".gembarq-btn", "border-top-color")).not.toBe(await look(".gembarq-btn", "border-bottom-color"));
  await pick("Green terminal", "retro-green", "terminal");
  expect(await look(".gembarq-btn", "font-family")).toContain("JetBrains Mono");
  await pick("Amber terminal", "retro-amber", "terminal");
  await pick("Minimal light", "minimal-light", "minimal");
  expect(await look(".gembarq-panel", "border-left-width")).toBe("0px");
  await pick("Minimal dark", "minimal-dark", "minimal");
  await pick("Signs black", "sign-black", "sign");
  expect(await look(".gembarq-panel-title", "background-color")).toBe("rgb(17, 17, 17)");
  await pick("Signs blue", "sign-blue", "sign");
  await pick("Signs yellow", "sign-yellow", "sign");
  await pick("Steel light", "industrial-light", "standard");
});

test("an app fits on every screen in each style", async ({ page }) => {
  await open(page, "example=tool_batch_processor");
  await page.getByRole("button", { name: "All screens" }).click();
  await page.getByRole("button", { name: "Look", exact: true }).click();
  for (const [label, style] of [["Retro desktop", "retro"], ["Green terminal", "terminal"], ["Minimal light", "minimal"], ["Signs black", "sign"]] as const) {
    await page.getByRole("radio", { name: label, exact: true }).click();
    await expect(page.locator(`article .gembarq-root[data-gembarq-style="${style}"]`)).toHaveCount(8);
    await expect(page.getByRole("status").filter({ hasText: "Everything fits on all 8 screens." })).toBeVisible();
  }
});

test("the toolbar above the layout stays on one line", async ({ page }) => {
  await open(page, "example=torque_log");
  // Studio uses the fonts of the computer, so there must be room for wider letters than these.
  await page.addStyleTag({ content: ".pane-toolbar * { letter-spacing: 0.8px; }" });
  const bar = page.locator(".layout-canvas .pane-toolbar");
  for (const width of [1920, 1660, 1600, 1440, 1366, 1280, 1200, 1100, 1024]) {
    await page.setViewportSize({ width, height: 800 });
    await expect.poll(async () => (await bar.boundingBox())!.height, { message: `${width} wide` }).toBeLessThan(52);
  }
});

test("Studio's own colour is remembered and leaves the app alone", async ({ page }) => {
  await open(page, "example=packing_alerts");
  const app = await cssVar(page, ".frame .gembarq-root", "--gembarq-primary");
  await page.getByRole("button", { name: "Appearance" }).click();
  await page.getByRole("radio", { name: "Dark" }).click();
  await page.getByRole("radio", { name: "Teal" }).click();
  await shot(page, "3-studio-in-teal");
  await expect(page.locator("html")).toHaveAttribute("data-accent", "teal");
  expect(await cssVar(page, ".frame .gembarq-root", "--gembarq-primary")).toBe(app);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-accent", "teal");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("the top bar is the window's title bar", async ({ page }) => {
  await open(page, "example=guided_entry&window=linux");
  const buttons = page.getByRole("group", { name: "Window" });
  await buttons.getByRole("button", { name: "Minimize" }).click();
  await buttons.getByRole("button", { name: "Maximize" }).click();
  await buttons.getByRole("button", { name: "Restore" }).click();
  await buttons.getByRole("button", { name: "Close" }).click();
  expect(await calls(page)).toEqual(["minimize", "toggleMaximize", "toggleMaximize", "close"]);

  // The empty part of the bar moves the window; its buttons and tabs do not.
  await page.getByRole("tab", { name: "Events" }).click();
  await page.getByRole("tab", { name: "Layout" }).click();
  expect(await calls(page)).toHaveLength(4);
  const bar = (await page.locator(".topbar").boundingBox())!;
  const tabs = (await page.locator(".nav-tabs").boundingBox())!;
  const gap = { x: tabs.x - 12, y: bar.y + bar.height / 2 };
  const drag = async (y: number): Promise<void> => {
    await page.mouse.move(gap.x, y);
    await page.mouse.down();
    await page.mouse.move(gap.x + 30, y + 20, { steps: 4 });
    await page.mouse.up();
  };
  await page.mouse.click(gap.x, gap.y);
  expect(await calls(page)).toHaveLength(4);
  await drag(gap.y);
  expect((await calls(page)).slice(4)).toEqual(["startDrag"]);
  await page.mouse.dblclick(gap.x, gap.y);
  expect((await calls(page)).slice(5)).toEqual(["toggleMaximize"]);

  // The buttons do not cover the bar's own, and stay in reach above a dialog.
  const publish = (await page.getByRole("button", { name: "Publish…" }).boundingBox())!;
  const group = (await buttons.boundingBox())!;
  expect(publish.x + publish.width).toBeLessThan(group.x);
  await page.keyboard.press("Control+/");
  await expect(page.getByRole("dialog")).toBeVisible();
  await buttons.getByRole("button", { name: "Minimize" }).click();
  await drag(10);
  expect((await calls(page)).slice(6)).toEqual(["minimize", "startDrag"]);
  await page.keyboard.press("Escape");

  // Full screen can be left with a button too (A-80); a browser tab never has the buttons.
  await setWindow(page, { fullscreen: true });
  await buttons.getByRole("button", { name: "Leave full screen" }).click();
  expect((await calls(page)).slice(8)).toEqual(["setFullscreen false"]);
  await open(page, "example=guided_entry");
  await expect(page.getByRole("group", { name: "Window" })).toHaveCount(0);
});
