import { expect, test } from "@playwright/test";
import { faults } from "./bars.js";

// Where a client PC keeps its log files (A-75): a few choices become the lines for its instancer.toml.
const shots = process.env["PR_SCREENSHOTS"];
test.use({ ...(shots ? { deviceScaleFactor: 2 } : {}) });

test("a shared log folder is set up without writing TOML", async ({ page }) => {
  await page.goto("/?example=mes_station_rest");
  await expect(page.getByRole("tree")).toBeVisible();
  await page.getByRole("button", { name: "Help" }).click();
  await page.getByRole("menuitem", { name: /Where logs go/ }).click();
  const dialog = page.getByRole("dialog", { name: "Log files on the client PC" });
  await expect(dialog).toContainText("Nothing to do. Every PC starts out like this.");
  if (shots) await page.screenshot({ path: `${shots}/1-usual.png` });

  await dialog.getByRole("radio", { name: /A shared folder/ }).click();
  const folder = dialog.getByLabel("Address of the shared folder");
  await folder.fill("nas");
  await expect(dialog.getByRole("alert")).toContainText("starts with the name of the server");
  await folder.fill("\\\\nas01\\gembarq\\logs");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(dialog.getByTestId("log-path")).toHaveText("\\\\nas01\\gembarq\\logs\\LINE01-ST07\\instancer_2026-12-25.log");
  await dialog.getByRole("radio", { name: "Problems only" }).click();
  await expect(dialog.locator(".pc-setup")).toHaveText("[log]\nlevel = \"warn\"\n\n[log.send]\nto = '\\\\nas01\\gembarq\\logs\\{instancer_id}'");

  // All PCs in one folder, with the PC in the name and a folder for each day (A-76).
  await dialog.getByLabel("In front of the file name").fill("a/b");
  await expect(dialog.getByRole("alert")).toContainText("A file name cannot contain /");
  await dialog.getByLabel("In front of the file name").fill("{instancer_id}_");
  await dialog.getByLabel("New folder").selectOption("day");
  await expect(dialog.getByTestId("log-path")).toHaveText("\\\\nas01\\gembarq\\logs\\2026-12-25\\LINE01-ST07_instancer_2026-12-25.log");
  await expect(dialog.locator(".pc-setup")).toContainText('new_folder = "day"');
  await expect(dialog.getByRole("list", { name: "Lines in the file" }).locator("li.away")).toHaveCount(2);
  await expect.poll(() => faults(page)).toEqual([]);
  // What is to be copied is in view next to the choices.
  await expect(dialog.getByRole("button", { name: "Copy" })).toBeInViewport();
  if (shots) await page.screenshot({ path: `${shots}/2-shared.png` });
  await dialog.getByRole("button", { name: "Done" }).click();

  // The same lines are there for the next PC, also from the Timeline.
  await page.getByRole("tab", { name: "Preview", exact: true }).click();
  await page.getByRole("tab", { name: "Timeline" }).click();
  await page.getByRole("button", { name: "Where logs go…" }).click();
  await expect(dialog.locator(".pc-setup")).toContainText("nas01");
});

test("the window fits a small screen", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  await page.goto("/?example=mes_station_rest");
  await page.getByRole("button", { name: "Help" }).click();
  await page.getByRole("menuitem", { name: /Where logs go/ }).click();
  const dialog = page.getByRole("dialog", { name: "Log files on the client PC" });
  await dialog.getByRole("radio", { name: /A folder on the PC/ }).click();
  await dialog.getByRole("radio", { name: "Everything" }).click();
  await dialog.getByLabel(/Write JSON/).check();
  await dialog.getByRole("button", { name: "Done" }).scrollIntoViewIfNeeded();
  await expect(dialog.getByRole("button", { name: "Done" })).toBeInViewport();
  await expect.poll(() => faults(page)).toEqual([]);
  if (shots) await page.screenshot({ path: `${shots}/3-small.png` });
});
