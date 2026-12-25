import { expect, test, type Page } from "@playwright/test";

// Amendments A-71 and A-72: Play opens the app in a real window of its own, from anywhere in
// Studio, and the made-up servers are set up with a few presses.

const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2 });
// Studio as it is the first time.
test.use({ storageState: { cookies: [], origins: [] } });

async function open(page: Page, example: string): Promise<void> {
  await page.goto(`/?example=${example}`);
  await expect(page.getByRole("tree")).toBeVisible();
}

async function play(page: Page, press: () => Promise<void>): Promise<Page> {
  const [app] = await Promise.all([page.waitForEvent("popup"), press()]);
  return app;
}

const size = (app: Page): Promise<number[]> => app.evaluate(() => [innerWidth, innerHeight]);
const shot = async (page: Page, name: string): Promise<void> => {
  if (!shots) return;
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${shots}/${name}.png` });
};

test("Play, pause and stop from the Layout: the app is a real window of the size of a client PC", async ({ page }) => {
  await open(page, "mes_station_rest");
  const controls = page.getByRole("group", { name: "Play" });
  await expect(controls.getByRole("button", { name: "Pause" })).toBeDisabled();
  const app = await play(page, () => page.keyboard.press("F5"));
  await expect(app.getByText("Operator sign-in")).toBeVisible();
  await expect.poll(() => size(app)).toEqual([1280, 800]);
  await expect.poll(() => app.title()).toBe("MES Station (REST) — 1280 × 800");
  // Studio stays where it was.
  await expect(page.getByRole("tab", { name: "Layout" })).toHaveAttribute("aria-selected", "true");
  await shot(page, "1-play-from-layout");

  // Nothing in the app moves while it is paused.
  await page.keyboard.press("F7");
  await expect(app.getByText("Paused")).toBeVisible();
  await expect(controls.getByRole("button", { name: "Go on" })).toBeVisible();
  await shot(app, "2-paused");
  await app.getByRole("button", { name: "Go on" }).click();
  await expect(app.getByText("Paused")).toBeHidden();
  await app.getByLabel("Badge").fill("OP-17");
  await app.getByRole("button", { name: "Start shift" }).click();
  await expect(app.getByText("SN-2026-0001").first()).toBeVisible();

  // Another size, while it plays. Chromium without a screen has no window to resize, so the test looks at what is asked.
  await app.evaluate(() => (window.resizeBy = (x, y) => void (document.body.dataset["by"] = `${x},${y}`)));
  await controls.getByRole("button", { name: "How to play" }).click();
  await shot(page, "3-play-menu");
  await page.getByRole("dialog", { name: "How to play" }).getByRole("radio", { name: /^1024 × 768/ }).click();
  await page.keyboard.press("Escape");
  await expect(app.locator("body")).toHaveAttribute("data-by", "-256,-32");

  // Restart uses the same window; Stop closes it.
  await controls.getByRole("button", { name: "Restart" }).click();
  await expect(app.getByText("Operator sign-in")).toBeVisible();
  await page.keyboard.press("F8");
  await expect.poll(() => app.isClosed()).toBe(true);
  await expect(controls.getByRole("button", { name: "Play", exact: true })).toBeVisible();
});

test("F6 plays the screen being worked on; an edit reaches the window; closing it stops the app", async ({ page }) => {
  await open(page, "mes_station_rest");
  await page.getByRole("tree").getByText("ShopFloor", { exact: true }).click();
  const app = await play(page, () => page.keyboard.press("F6"));
  await expect(app.getByText("MES ONLINE")).toBeVisible();
  await page.evaluate(async () => {
    const s = window.__gembarqStudio!.store!;
    await s.replaceText(s.text.replace('"MES ONLINE"', '"All good"'), "test");
  });
  // The same screen, changed.
  await expect(app.getByText("All good")).toBeVisible();
  await app.close();
  await expect(page.getByRole("group", { name: "Play" }).getByRole("button", { name: "Play", exact: true })).toBeVisible();
});

test("a browser that blocks the window says what to do, and the app plays inside Studio", async ({ page }) => {
  await page.addInitScript(() => (window.open = () => null));
  await open(page, "mes_station_rest");
  await page.keyboard.press("F5");
  await expect(page.getByRole("alert").getByText(/Allow pop-up windows for this page/).first()).toBeVisible();
  await page.getByRole("button", { name: "How to play" }).click();
  await page.getByRole("radio", { name: "Inside Studio" }).click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("F5");
  await expect(page.frameLocator('iframe[title="Live preview"]').getByText("Operator sign-in")).toBeVisible();
});

test("a made-up server: a problem in two presses, the case that answered, and the way back from the Timeline", async ({ page }) => {
  await open(page, "mes_station_rest");
  const app = await play(page, () => page.keyboard.press("F5"));
  await page.getByRole("tab", { name: "Preview" }).click();
  const servers = page.getByRole("region", { name: "Servers" });
  await servers.getByRole("button", { name: /^POST login/ }).click();
  await servers.getByRole("button", { name: "Add a case to Mes.login" }).click();
  await shot(page, "4-ready-made-cases");
  await page.getByRole("button", { name: /^403 Not allowed/ }).click();
  await expect(servers.getByRole("combobox", { name: "Status" })).toHaveValue("403");
  await shot(page, "5-one-case");
  // It is in the running app already.
  await page.waitForTimeout(400);
  await app.getByLabel("Badge").fill("OP-17");
  await app.getByRole("button", { name: "Start shift" }).click();
  await expect(servers.getByText("Answered")).toBeVisible();
  await expect(app.getByText("Operator sign-in")).toBeVisible();

  // Left out again, the old answers have their turn.
  await servers.getByRole("checkbox", { name: "Use this case" }).first().uncheck();
  await page.waitForTimeout(400);
  await app.getByRole("button", { name: "Start shift" }).click();
  await expect(app.getByText("SN-2026-0001").first()).toBeVisible();

  // From a call in the Timeline to its answer.
  await servers.getByRole("button", { name: /^POST login/ }).click();
  await page.getByRole("tab", { name: /^Timeline/ }).click();
  await page.getByTestId("timeline").getByText(/Mes\.items/).first().click();
  await page.getByRole("button", { name: "Change this answer" }).click();
  await expect(servers.getByRole("table", { name: "What it sends" })).toBeVisible();
});

test("a server that keeps what the app changes, and a scenario where it is off", async ({ page }) => {
  await open(page, "rest_orders");
  await page.getByRole("tab", { name: "Preview" }).click();
  await page.getByRole("tab", { name: "Data", exact: true }).click();
  const cell = page.getByRole("region", { name: "Data", exact: true }).getByLabel("partNo, row 1", { exact: true });
  await cell.fill("NEW-PART");
  await cell.press("Tab");
  await shot(page, "6-rows-of-a-server");
  const app = await play(page, () => page.keyboard.press("F5"));
  await expect(app.getByText("NEW-PART")).toBeVisible();
  await page.getByRole("tab", { name: "Servers", exact: true }).click();
  const servers = page.getByRole("region", { name: "Servers" });
  await servers.getByRole("button", { name: "Add a scenario" }).click();
  await page.getByRole("button", { name: /^Server is off/ }).click();
  await expect(servers.getByLabel("Scenario in use")).toHaveValue("server_down_2");
  await page.getByRole("button", { name: "Restart" }).click();
  await expect(app.getByText(/connection/i).first()).toBeVisible();
});
