import { expect, test, type Locator, type Page } from "@playwright/test";

// Amendment A-58: one layout on every computer. Needs a browser, because it is all about layout.

const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2 });

const text = (page: Page): Promise<string> => page.evaluate(() => window.__gembarqStudio?.store?.text ?? "");
const shot = async (page: Page, name: string): Promise<void> => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
};

/** Replaces the text of the app that is open. */
async function write(page: Page, layout: string): Promise<void> {
  await page.evaluate(async (l) => {
    const store = window.__gembarqStudio!.store!;
    const at = store.text.indexOf("  layout {");
    await store.replaceText(`${store.text.slice(0, at)}  layout {\n${l}\n  }\n}\n`, "Edit");
  }, layout);
}

/** Shows the running app on a screen of this size. */
async function pickScreen(page: Page, root: Locator, size: string): Promise<void> {
  await page.getByRole("button", { name: "Screen to try it on" }).click();
  await page.getByRole("radio", { name: size }).click();
  await expect.poll(() => root.evaluate(() => `${innerWidth} × ${innerHeight}`)).toBe(size);
}

for (const example of ["torque_log", "batch_record", "guided_entry", "packing_alerts", "log_files", "report_reader", "shared_results", "rest_orders", "work_instructions", "part_picker", "mes_station_rest", "tool_batch_processor"]) {
  test(`${example} fits on every screen`, async ({ page }) => {
    await page.goto(`/?example=${example}`);
    await page.getByRole("button", { name: "All screens" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Everything fits on all 8 screens." })).toBeVisible();
    if (example === "torque_log") await shot(page, "1-all-screens");
  });
}

test("what does not fit is named, and one click makes it fit", async ({ page }) => {
  await page.goto("/?example=packing_alerts");
  await expect(page.getByRole("tree")).toBeVisible();
  await write(
    page,
    `    Grid(cols: 12, gap: 16, padding: 24) {
      Flex(gap: 8, wrap: false, span: 6) {
        Button(text: "Confirminspection")
        Button(text: "Sendtorework")
        Button(text: "Calltheleader")
        Button(text: "Printthelabel")
      }
      NumberInput(label: "Quantity", bind: local.packed, span: { sm: 1, lg: 3 })
    }`,
  );
  await page.getByRole("button", { name: "All screens" }).click();
  const all = page.getByRole("region", { name: "All screens" });
  const small = all.getByRole("article", { name: "800 × 600" });
  // The apps in the pictures have status texts of their own.
  await expect(all.locator(".as-head")).toContainText("Something does not fit on");
  await expect(small).toContainText("is too narrow to type in");
  await expect(small).toContainText("covers what is next to it");
  await expect(all.getByRole("article", { name: "2560 × 1440" })).toContainText("Fits");
  await shot(page, "2-does-not-fit");
  // Wider on small screens only; the large ones keep theirs.
  await small.getByRole("button", { name: "Make it wider here" }).click();
  await expect.poll(() => text(page)).toContain("span: { sm: 2, md: 1, lg: 3 }");
  // The row wraps from the button that sticks out of it.
  await small.getByRole("button", { name: "Let the row wrap" }).first().click();
  await expect.poll(() => text(page)).toContain("Flex(gap: 8, wrap: true, span: 6)");
  await expect(small).not.toContainText("covers what is next to it");
  // The words open the piece on that screen.
  await page.getByRole("region", { name: "All screens" }).getByRole("article", { name: "1024 × 768" }).getByRole("button", { name: /too narrow/ }).click();
  await expect(all).toBeHidden();
  await expect(page.getByRole("radio", { name: "1024 × 768" })).toBeChecked();
  await expect(page.locator(".sel-label")).toContainText("Number box");
});

test("width and height are chosen for each kind of screen without typing", async ({ page }) => {
  await page.goto("/?example=torque_log");
  await page.locator(".frame .gembarq-table-wrap").click({ position: { x: 30, y: 80 } });
  await page.getByRole("button", { name: "Size", exact: true }).click();
  const panel = page.locator(".setup-panel");
  await expect(panel.getByRole("radio", { name: "Fill" })).toBeChecked();
  // The panel is not built anew by a choice: that would blink, and lose the place of the keyboard.
  await panel.evaluate((el) => (el.dataset["same"] = "yes"));
  await panel.getByRole("radiogroup", { name: "Width on large screens" }).getByRole("radio", { name: "Half" }).click();
  await expect.poll(() => text(page)).toContain("DataTable#history(span: { sm: 12, lg: 6 }");
  await expect(panel.getByRole("radiogroup", { name: "Width on small screens" }).getByRole("radio", { name: "The whole width" })).toBeChecked();
  await expect(page.locator('.setup-panel[data-same="yes"]')).toBeVisible();
  await shot(page, "3-size-panel");
  await panel.getByRole("radio", { name: "Third", exact: true }).click();
  await expect.poll(() => text(page)).toMatch(/DataTable#history\([^{]*\{ sm: 12, lg: 6 \}[^{]*size: Size\.Small/);
  await expect.poll(() => text(page)).not.toContain("fill: true");
  // Both settings of a height are one step to undo.
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => text(page)).toContain("fill: true");
  await expect.poll(() => text(page)).not.toContain("Size.Small");
});

test("the running app grows with the window, and stacked tables share it", async ({ page }) => {
  await page.goto("/?example=tool_batch_processor");
  await expect(page.getByRole("tree")).toBeVisible();
  await page.getByRole("tab", { name: "Preview" }).click();
  const app = page.frameLocator('iframe[title="Live preview"]');
  const root = app.locator(".gembarq-root");
  const pick = (size: string): Promise<void> => pickScreen(page, root, size);
  const scale = (): Promise<number> => root.evaluate((el) => Number(getComputedStyle(el).getPropertyValue("--gembarq-scale")));
  for (const [size, wanted] of [["800 × 600", 0.9], ["1366 × 768", 1], ["2560 × 1440", 1.29]] as const) {
    await pick(size);
    // The window has its new size a frame before the app is told of it.
    await expect.poll(scale).toBe(wanted);
    await expect.poll(() => root.evaluate((el) => el.scrollWidth <= innerWidth)).toBe(true);
    await shot(page, `4-running-${size.replace(" × ", "x")}`);
  }
});

test("a form above a table fits the window, and a locked field is grey (A-78)", async ({ page }) => {
  await page.goto("/?example=torque_log");
  await expect(page.getByRole("tree")).toBeVisible();
  await write(
    page,
    `    Grid(cols: 12, gap: 16, padding: 24) {
      Heading(text: "Torque check", span: 12)
      TextInput(label: "Operator", bind: local.operator, span: 12)
      TextInput(label: "Tool", bind: local.tool, readonly: true, span: 12)
      TextInput(label: "Serial", bind: local.serial, enabled: false, span: 12)
      Select(label: "Line", bind: local.tool, options: ["A", "B"], enabled: false, span: 12)
      DataTable(rows: local.records, row_key: "serial", fill: true, span: 12) {
        Column(title: "Serial", value: row.serial)
      }
    }`,
  );
  await page.getByRole("tab", { name: "Preview" }).click();
  const app = page.frameLocator('iframe[title="Live preview"]');
  const root = app.locator(".gembarq-root");
  const pick = (size: string): Promise<void> => pickScreen(page, root, size);
  for (const size of ["1366 × 768", "1920 × 1080", "2560 × 1440"]) {
    await pick(size);
    await expect.poll(() => root.evaluate(() => document.documentElement.scrollHeight - innerHeight), size).toBe(0);
    // It takes the rest: only the padding is left below the table.
    expect(await app.locator(".gembarq-table-wrap").evaluate((el) => innerHeight - el.getBoundingClientRect().bottom), size).toBeLessThan(40);
  }
  await shot(page, "5-form-above-table");
  const background = (label: string): Promise<string> => app.getByLabel(label).evaluate((el) => getComputedStyle(el).backgroundColor);
  const open = await background("Operator");
  const grey = await background("Tool");
  expect(grey).not.toBe(open);
  expect(await background("Serial")).toBe(grey);
  expect(await background("Line")).toBe(grey);
});

test("a screen that is one column has its pieces in the middle of the window (A-78)", async ({ page }) => {
  await page.goto("/?example=torque_log");
  await expect(page.getByRole("tree")).toBeVisible();
  await write(
    page,
    `    Flex(direction: "column", justify: "center", align: "center") {
      Button(text: "In the middle")
    }`,
  );
  await page.getByRole("tab", { name: "Preview" }).click();
  const app = page.frameLocator('iframe[title="Live preview"]');
  const root = app.locator(".gembarq-root");
  const pick = (size: string): Promise<void> => pickScreen(page, root, size);
  for (const size of ["1024 × 768", "2560 × 1440"]) {
    await pick(size);
    const off = (): Promise<number> =>
      app.getByRole("button", { name: "In the middle" }).evaluate((el) => {
        const box = el.getBoundingClientRect();
        return Math.abs(box.top + box.height / 2 - innerHeight / 2);
      });
    await expect.poll(off, size).toBeLessThan(2);
  }
});
