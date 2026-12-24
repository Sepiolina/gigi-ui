import { expect, test, type Page } from "@playwright/test";

// Amendment A-63: nothing overlaps in a small window, and what changes size or place glides there.

const shots = process.env["PR_SCREENSHOTS"];
test.use({ viewport: { width: 1024, height: 640 }, ...(shots ? { deviceScaleFactor: 2 } : {}) });

const shot = async (page: Page, name: string): Promise<void> => {
  if (!shots) return;
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${shots}/${name}.png` });
};

const open = async (page: Page, example: string): Promise<void> => {
  await page.goto(`/?example=${example}`);
  await expect(page.getByRole("tree")).toBeVisible();
};
const pick = (page: Page, name: string): Promise<void> => page.locator(".project-tree .row .label", { hasText: name }).first().click();
/** Waits until nothing slides any more. */
const atRest = (page: Page): Promise<void> => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity)).then(() => undefined);

/** Controls of the bars that lie on one another, stick out, or went to a second row. */
const faults = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const out: string[] = [];
    const shown = (e: Element): boolean => e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && e.getBoundingClientRect().width > 1;
    const say = (e: Element): string => (e.getAttribute("aria-label") ?? e.textContent ?? "").trim().slice(0, 30) || e.className;
    for (const bar of document.querySelectorAll(".topbar, .pane-toolbar, .side-head, .status-bar, .project-tree .tree-filter, .timeline > header, .floating.sp-panel")) {
      if (!shown(bar)) continue;
      const b = bar.getBoundingClientRect();
      const parts = [...bar.querySelectorAll("button, select, input:not([type=checkbox]):not([type=radio])")].filter((e) => shown(e) && !e.closest(".sheet-tabs"));
      parts.forEach((e, i) => {
        const r = e.getBoundingClientRect();
        if (r.right > b.right + 1 || r.left < b.left - 1 || r.bottom > b.bottom + 1 || r.top < b.top - 1) out.push(`${bar.className}: “${say(e)}” sticks out`);
        for (const o of parts.slice(i + 1)) {
          const q = o.getBoundingClientRect();
          if (Math.min(r.right, q.right) - Math.max(r.left, q.left) > 2 && Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) > 2) out.push(`${bar.className}: “${say(e)}” and “${say(o)}” overlap`);
        }
      });
      if (bar.matches(".pane-toolbar") && b.height > 60) out.push(`${bar.className}: more than one row`);
    }
    return out;
  });

type Frame = Record<string, readonly [number, number, number, number] | null>;
/** Notes where things are in every frame while `act` runs. */
async function film(page: Page, watch: Record<string, string>, act: () => Promise<void>): Promise<Frame[]> {
  await page.evaluate((w) => {
    const frames: Record<string, unknown>[] = [];
    let on = true;
    const step = (): void => {
      frames.push(Object.fromEntries(Object.entries(w).map(([k, q]) => {
        const e = document.querySelector(q);
        if (!e?.checkVisibility({ checkVisibilityCSS: true })) return [k, null];
        const b = e.getBoundingClientRect();
        return [k, [b.left, b.top, b.width, b.height].map(Math.round)];
      })));
      if (on) requestAnimationFrame(step);
    };
    step();
    (window as unknown as { __film: () => unknown }).__film = () => ((on = false), frames);
  }, watch);
  await act();
  await page.waitForTimeout(500);
  return page.evaluate(() => (window as unknown as { __film: () => Frame[] }).__film());
}
const values = (frames: readonly Frame[], k: string, side: 0 | 1 | 2 | 3): Set<number | null> => new Set(frames.map((f) => f[k]?.[side] ?? null));

test("no bar overlaps, sticks out or wraps in a small window", async ({ page }) => {
  await open(page, "mes_station_rest");
  expect(await faults(page)).toEqual([]);
  await shot(page, "1-small-window");
  await pick(page, "Button #sign_in");
  await page.getByRole("button", { name: "Code below" }).click();
  await atRest(page);
  expect(await faults(page)).toEqual([]);
  // The bar under the picked piece goes to a second row instead of under the Inspector.
  const [bar, stage] = [(await page.locator(".quick-bar").boundingBox())!, (await page.locator(".layout-canvas .stage").boundingBox())!];
  expect(bar.x + bar.width).toBeLessThanOrEqual(stage.x + stage.width);
  await shot(page, "2-small-window-all-panels");
  for (const place of ["Events", "Diagrams", "Preview"]) {
    await page.getByRole("tab", { name: place, exact: true }).click();
    await atRest(page);
    expect(await faults(page), place).toEqual([]);
  }
  await page.getByRole("tab", { name: "Timeline" }).click();
  await atRest(page);
  expect(await faults(page), "Timeline").toEqual([]);
});

test("the size panel and the Help menu have room for their words", async ({ page }) => {
  await open(page, "log_files");
  await page.getByRole("button", { name: /other screen size/i }).click();
  await atRest(page);
  const use = page.getByRole("button", { name: "Use this size" });
  const [inner, outer] = [(await use.boundingBox())!, (await page.locator(".floating", { has: use }).boundingBox())!];
  expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width - 8);
  // The tip of the button would lie over the panel it opened.
  await page.waitForTimeout(700);
  await expect(page.locator(".tip.on")).toHaveCount(0);
  await shot(page, "3-screen-size");
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Help", exact: true }).click();
  const menu = page.getByRole("menu", { name: "Help" });
  await expect(menu).toBeVisible();
  const cut = await menu.evaluate((m) => [...m.querySelectorAll('[role="menuitem"]')].filter((r) => r.scrollHeight > r.clientHeight + 1).map((r) => r.textContent));
  expect(cut).toEqual([]);
  // One marked row: the pointer moves the mark of the keyboard.
  const row = menu.getByRole("menuitem").nth(2);
  await row.hover();
  await expect(row).toBeFocused();
  await atRest(page);
  const colours = await menu.getByRole("menuitem").evaluateAll((l) => l.map((r) => getComputedStyle(r).backgroundColor));
  expect(new Set(colours.filter((_, i) => i !== 2)).size).toBe(1);
  await shot(page, "4-help");
});

test("panels slide, and the marks on the canvas never blink", async ({ page }) => {
  await open(page, "log_files");
  const opening = await film(page, { stage: ".layout-canvas" }, () => pick(page, "File viewer"));
  const widths = values(opening, "stage", 2);
  expect(widths.size, "the canvas goes to its new width in steps").toBeGreaterThan(4);
  expect(widths.has(null)).toBe(false);

  const edit = await film(page, { box: ".sel-box", app: ".frame .gembarq-root > main > *" }, async () => {
    await page.locator(".inspector").getByRole("textbox", { name: "height" }).or(page.locator(".inspector .prop input").first()).first().fill("300");
    await page.keyboard.press("Enter");
    await page.evaluate(() => window.__gembarqStudio?.store?.settled());
  });
  expect(edit.some((f) => f["box"] === null), "the selection box vanished").toBe(false);
  expect(edit.some((f) => f["app"] === null), "the app vanished").toBe(false);
});

test("nothing slides when the computer asks for less motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "log_files");
  const frames = await film(page, { stage: ".layout-canvas" }, () => pick(page, "File viewer"));
  expect(values(frames, "stage", 2).size).toBeLessThanOrEqual(3);
});

test("a setting stays in its place, and the suggestions keep their size", async ({ page }) => {
  await open(page, "log_files");
  await pick(page, "File viewer");
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await inspector.locator("details summary").first().click();
  await atRest(page);
  const order = (): Promise<string[]> => inspector.locator(".prop").evaluateAll((l) => l.map((p) => p.querySelector("input, select, textarea")?.getAttribute("aria-label") ?? ""));
  const before = await order();
  await inspector.getByRole("radiogroup", { name: "Choose size" }).getByRole("radio", { name: "Giant" }).click();
  await page.evaluate(() => window.__gembarqStudio?.store?.settled());
  expect(await order()).toEqual(before);
  await inspector.getByRole("button", { name: "Remove size" }).click();
  await page.evaluate(() => window.__gembarqStudio?.store?.settled());
  expect(await order()).toEqual(before);

  await inspector.getByRole("textbox", { name: "size", exact: true }).click();
  const list = page.locator(".floating.suggest");
  await expect(list).toBeVisible();
  await atRest(page);
  await shot(page, "5-suggestions");
  const frames = await film(page, { list: ".floating.suggest" }, async () => {
    for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowDown");
  });
  expect(values(frames, "list", 0).size).toBe(1);
  expect(values(frames, "list", 2).size).toBe(1);
});

test("a message floats: the work under it does not move", async ({ page }) => {
  await open(page, "log_files");
  await page.getByRole("button", { name: "Code below" }).click();
  await atRest(page);
  const frames = await film(page, { panes: "main.panes", canvas: ".layout-canvas" }, async () => {
    await page.locator(".cm-line").first().click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.insertText("\nzzz (");
    await expect(page.getByText("Text has errors — fix to resume visual editing.")).toBeVisible();
  });
  for (const k of ["panes", "canvas"]) expect(values(frames, k, 1).size, k).toBe(1);
  // Not over the code that has to be mended.
  const card = (await page.locator(".message.danger").boundingBox())!;
  const code = (await page.locator(".bottom-panel").boundingBox())!;
  expect(card.y + card.height).toBeLessThanOrEqual(code.y);
  await shot(page, "6-message");
});
