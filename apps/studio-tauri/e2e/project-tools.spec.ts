import { expect, test, type Page } from "@playwright/test";

// Amendment A-33: project folder, welcome screen, problems in place, crash recovery,
// pre-publish checklist, screen templates, help and compact density.

const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2, viewport: { width: 1366, height: 768 } });

function docText(page: Page): Promise<string> {
  return page.evaluate(() => window.__gembarqStudio?.store?.text ?? "");
}

async function replaceText(page: Page, from: string, to: string): Promise<void> {
  await page.evaluate(
    async ([a, b]) => {
      const store = window.__gembarqStudio?.store;
      if (!store) throw new Error("no document");
      await store.replaceText(store.text.replace(a!, b!), "Edit");
    },
    [from, to],
  );
}

test("welcome screen: new project folder, examples and recent files", async ({ page }) => {
  await page.goto("/?example=welcome");
  const start = page.getByRole("region", { name: "Start" });
  await expect(start.getByRole("button", { name: /Guided entry \(InputFlow\)/ })).toBeVisible();
  await expect(page.getByRole("region", { name: "Recent" })).toContainText("Files you open show up here.");
  if (shots) await page.screenshot({ path: `${shots}/welcome.png` });

  await start.getByRole("button", { name: /New project…/ }).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await dialog.getByLabel("App name").fill("Line 7 Packing");
  await expect(dialog.getByText(".gitattributes")).toBeVisible();
  // Files for AI assistants only when asked for (A-51).
  await expect(dialog.getByText("AGENTS.md", { exact: true })).toHaveCount(0);
  const ai = dialog.getByRole("checkbox", { name: "Add files for AI coding assistants" });
  await ai.check();
  await expect(dialog.getByText("AGENTS.md", { exact: true })).toBeVisible();
  await ai.uncheck();
  await expect(dialog.getByText("AGENTS.md", { exact: true })).toHaveCount(0);
  if (shots) await dialog.screenshot({ path: `${shots}/new-project.png` });
  await dialog.getByRole("button", { name: "Create folder…" }).click();
  await expect(page.locator(".doc-name")).toHaveText("line-7-packing");
  await expect(page.getByRole("status").filter({ hasText: "git init" })).toBeVisible();
  expect(await page.evaluate(() => window.__gembarqStudio?.file?.path)).toBe("/projects/line-7-packing/line-7-packing.gembarq");

  // An example opens as an unsaved copy.
  await page.goto("/?example=welcome");
  await page.getByRole("button", { name: /Guided entry \(InputFlow\)/ }).click();
  await expect(page.locator(".doc-name")).toHaveText("guided_entry");
  await expect(page.getByText("not saved", { exact: true })).toBeVisible();
});

test("problems show on the widget, the sheet row and the outline", async ({ page }) => {
  await page.goto("/?example=mes_station_rest");
  await expect(page.getByRole("tree")).toBeVisible();
  const canvas = page.getByRole("region", { name: "Layout Canvas" });
  await expect(canvas.locator("[data-widget-name='sign_in']")).toBeVisible();

  await replaceText(page, 'text: "Start shift"', "text: start_label");
  const dot = canvas.getByRole("button", { name: "1 error in Button #sign_in" });
  await expect(dot).toBeVisible();
  await expect(page.getByRole("tree").getByRole("img", { name: "1 error" })).toBeVisible();
  await dot.click();
  const pop = canvas.getByRole("group", { name: "Problems in Button #sign_in" });
  await expect(pop).toContainText("start_label");
  // Next to its dot, although the canvas is scaled.
  const [d, p] = [(await dot.boundingBox())!, (await pop.boundingBox())!];
  expect(Math.abs(p.x - d.x)).toBeLessThan(20);
  expect(Math.abs(p.y - (d.y + d.height))).toBeLessThan(30);
  if (shots) await page.screenshot({ path: `${shots}/problem-dot.png` });
  await canvas.getByRole("button", { name: "Show in code" }).click();
  await expect(page.getByRole("region", { name: "Text view" })).toBeVisible();
});

test("crash recovery offers the unsaved changes again", async ({ page }) => {
  await page.goto("/?example=mes_station_rest");
  await expect(page.getByRole("tree")).toBeVisible();
  await replaceText(page, 'text: "Start shift"', 'text: "Begin"');
  await expect
    .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("gembarq.studio.draft:mes_station_rest.gembarq") ?? "{}").text ?? ""))
    .toContain('text: "Begin"');

  // The tab goes away without saving (the browser's own warning is answered "leave").
  page.on("dialog", (d) => void d.accept());
  await page.reload();
  const banner = page.getByRole("alert").filter({ hasText: "Unsaved changes to mes_station_rest.gembarq" });
  await expect(banner).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/recovery.png` });
  await banner.getByRole("button", { name: "Restore" }).click();
  await expect.poll(() => docText(page)).toContain('text: "Begin"');
});

test("screen templates add a working station", async ({ page }) => {
  await page.goto("/?example=new_app");
  await expect(page.getByRole("tree")).toBeVisible();
  await page.getByRole("button", { name: "Add a screen…" }).click();
  const dialog = page.getByRole("dialog", { name: "Add a screen" });
  if (shots) await dialog.screenshot({ path: `${shots}/templates.png` });
  await dialog.getByRole("button", { name: /List \+ detail/ }).click();
  await expect(page.getByRole("combobox", { name: "Station" })).toHaveValue("Items");
  const canvas = page.getByRole("region", { name: "Layout Canvas" });
  await expect(canvas.getByText("Bracket")).toBeVisible();
  await expect(page.getByRole("button", { name: /Problems: 0 errors/ })).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/template-added.png` });
});

test("publish checklist, help and compact density", async ({ page }) => {
  await page.goto("/?example=mes_station_rest");
  await expect(page.getByRole("tree")).toBeVisible();

  await page.getByRole("button", { name: "Publish…" }).click();
  const checks = page.getByRole("region", { name: "Before you publish" });
  await expect(checks).toContainText("No errors");
  await expect(checks).toContainText("Every API endpoint has a mock (3)");
  if (shots) await page.getByRole("dialog").screenshot({ path: `${shots}/publish-checklist.png` });
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: "Button #sign_in" }).click();
  await page.getByRole("button", { name: "What is variant?" }).click();
  await expect(page.getByRole("status").filter({ hasText: "main action" })).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/help-tip.png` });

  await page.keyboard.press("ControlOrMeta+/");
  const keys = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(keys.getByRole("region", { name: "Layout canvas" })).toContainText("Zoom in");
  if (shots) await keys.screenshot({ path: `${shots}/shortcuts.png` });
  await page.keyboard.press("Escape");
  await expect(keys).toBeHidden();

  const topbarBefore = await page.locator(".topbar").boundingBox();
  await page.getByRole("button", { name: "Compact layout" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-density", "compact");
  const topbarAfter = await page.locator(".topbar").boundingBox();
  expect(topbarAfter!.height).toBeLessThan(topbarBefore!.height);
  if (shots) await page.screenshot({ path: `${shots}/compact.png` });
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-density", "compact");
});
