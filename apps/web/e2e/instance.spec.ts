import { expect, test, type Locator } from "@playwright/test";
import { instanceTab, sharedInstance } from "./helpers";
import { adminState, teamUrl } from "./test-user";

// Runs in the "instance" project, after "devtools" and before "production": it reads
// "shop", which e2e/instances.spec.ts created on build-server with the fixture
// repository, and changes nothing on it. Its Shell tab is e2e/devtools.spec.ts's.

test.describe.configure({ mode: "serial" });

let instancePath = "";
let instanceId = "";

test.beforeAll(async ({ browser }) => {
  // Opens the instance the way a user does: from its card on the Instances list.
  const page = await browser.newPage({ baseURL: process.env.ZILL_E2E_BASE_URL, storageState: adminState });
  await page.goto("/");
  await expect(page).toHaveURL(teamUrl);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Instances" }).click();
  await page.getByRole("article", { name: "shop" }).getByRole("link", { name: "shop" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "shop" })).toBeVisible();
  instancePath = new URL(page.url()).pathname;
  [, , , , instanceId] = instancePath.split("/");
  expect(instancePath).toBe(sharedInstance("shop").path);
  await page.close();
});

test("Overview shows the instance, its last update, backup, CPU and RAM, repositories and activity", async ({
  page,
}) => {
  await page.goto(instancePath);
  await expect(instanceTab(page, "Overview")).toHaveAttribute("aria-current", "page");

  const summary = page.getByRole("region", { name: "Instance", exact: true });
  await expect(summary).toContainText("Running");
  await expect(summary.getByRole("link", { name: "shop.zill.test" })).toHaveAttribute("href", "http://shop.zill.test");
  await expect(summary).toContainText("Community");
  await expect(summary.getByRole("link", { name: "build-server" })).toBeVisible();
  await expect(summary).toContainText("17.0, Python 3.10");
  await expect(summary).toContainText(`zill_${instanceId}`);

  const update = page.getByRole("region", { name: "Last update" });
  await expect(update).toContainText("Succeeded");
  await expect(update).toContainText("Update now");
  await expect(update.getByRole("list", { name: "Commits" })).toContainText("sample_addons");
  await expect(update).toContainText(/Finished\s*(just now|\d+ (min|h|d) ago)/);
  await expect(update.getByRole("link", { name: "View update" })).toHaveAttribute(
    "href",
    new RegExp(`${instancePath}/updates/[0-9a-z-]+$`),
  );

  const resources = page.getByRole("region", { name: "Backup and resources" });
  await expect(resources).toContainText("Never");
  await expect(resources.getByRole("meter", { name: "CPU" })).toBeVisible();
  await expect(resources.getByRole("meter", { name: "RAM" })).toHaveAttribute("aria-valuetext", / of |^No reading/);

  const repositories = page.getByRole("region", { name: "Repositories" });
  await expect(repositories).toContainText("sample_addons");
  await expect(repositories).not.toContainText("Not deployed yet");

  const activity = page.getByRole("complementary", { name: "Activity" });
  await expect(activity).toContainText(/Update of shop/);
});

test("each tab is its own URL and survives a reload", async ({ page }) => {
  await page.goto(instancePath);
  const tabs = page.getByRole("navigation", { name: "Sections" }).getByRole("link");
  await expect
    .poll(() => tabs.allTextContents())
    .toEqual(["Overview", "Repositories", "Updates", "Logs", "Mail", "Shell", "Metrics", "Backups", "Settings"]);

  // What each tab shows, to know the right page is open.
  const shows: [string, string, () => Locator][] = [
    ["Repositories", "/repositories", () => page.getByRole("table", { name: "Repositories" })],
    ["Updates", "/updates", () => page.getByRole("row").filter({ hasText: "Succeeded" }).first()],
    ["Logs", "/logs", () => page.getByLabel("Odoo log").filter({ visible: true })],
    ["Mail", "/mail", () => page.getByRole("button", { name: "Refresh" })],
    ["Shell", "/shell", () => page.getByRole("region", { name: "Shell" })],
    ["Metrics", "/metrics", () => page.getByRole("group", { name: "Time range" })],
    ["Backups", "/backups", () => page.getByText("No backups yet.").filter({ visible: true })],
    ["Settings", "/settings", () => page.getByRole("region", { name: "Danger zone" })],
    ["Overview", "", () => page.getByRole("region", { name: "Last update" })],
  ];
  for (const [name, suffix, content] of shows) {
    await test.step(name, async () => {
      await instanceTab(page, name).click();
      await expect(page).toHaveURL(`${instancePath}${suffix}`);
      await expect(instanceTab(page, name)).toHaveAttribute("aria-current", "page");
      await expect(content()).toBeVisible();

      await page.reload();
      await expect(page).toHaveURL(`${instancePath}${suffix}`);
      await expect(instanceTab(page, name)).toHaveAttribute("aria-current", "page");
      await expect(content()).toBeVisible();
    });
  }
});

test("an update's page, under the Updates tab, shows its commits, upgrade and log", async ({ page }) => {
  await page.goto(`${instancePath}/updates`);
  await page.locator('[data-list="primary"] tbody tr').filter({ hasText: "Creation" }).click();
  await expect(page).toHaveURL(new RegExp(`${instancePath}/updates/[0-9a-z-]+$`));
  await expect(instanceTab(page, "Updates")).toHaveAttribute("aria-current", "page");
  const summary = page.getByRole("region", { name: "Update", exact: true });
  await expect(summary).toContainText("Creation");
  await expect(summary).toContainText("Created by this update");
  await expect(page.getByText("No repository: the instance runs Odoo's own modules.")).toBeVisible();
  await expect(page.getByLabel("Update log").filter({ visible: true })).not.toBeEmpty();
});

test('the "⋯" menu lists Restart, Copy database from… and Back up now, then Remove instance last, in red', async ({
  page,
}) => {
  await page.goto(instancePath);
  const actions = page.locator("[data-page-actions]");
  await expect(actions.getByRole("button", { name: "Update now" })).toBeVisible();
  await expect(actions.locator("[data-primary-action]")).toHaveText("Open Odoo");
  await expect(actions.locator("[data-primary-action]")).toHaveAttribute("href", /^http:\/\/shop\.zill\.test/);

  await page.getByRole("button", { name: "More actions" }).click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem")).toHaveText(["Restart", "Copy database from…", "Back up now", "Remove instance…"]);
  const remove = menu.getByRole("menuitem", { name: "Remove instance…" });
  await expect(remove).toHaveAttribute("data-destructive", "");
  // A separator sets it apart, and it is red: its text has more red than green or blue.
  await expect(menu.getByRole("separator")).toHaveCount(1);
  const [red, green, blue] = await remove.evaluate((node) =>
    getComputedStyle(node).color.match(/[\d.]+/g)!.slice(0, 3).map(Number),
  );
  expect(red).toBeGreaterThan(green + 50);
  expect(red).toBeGreaterThan(blue + 50);

  // It asks first, in the same dialog as the danger zone on Settings; nothing is removed here.
  await remove.click();
  const dialog = page.getByRole("alertdialog", { name: "Remove shop?" });
  await expect(dialog.getByRole("button", { name: "Remove instance", exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();

  await instanceTab(page, "Settings").click();
  await page.getByRole("region", { name: "Danger zone" }).getByRole("button", { name: "Remove instance…" }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
});

test("Settings shows the name, server and version read-only, the domain and Production", async ({ page }) => {
  await page.goto(`${instancePath}/settings`);
  const general = page.getByRole("region", { name: "General" });
  // Fixed at creation, so text rather than fields.
  await expect(general.getByRole("term")).toHaveText(["Name", "Server", "Odoo version"]);
  await expect(general.getByRole("definition")).toHaveText(["shop", "build-server", "17.0"]);
  await expect(general.getByRole("textbox", { name: "Name", exact: true })).toHaveCount(0);
  await expect(general.getByRole("textbox", { name: "Domain" })).toHaveAttribute("placeholder", "shop.zill.test");
  await expect(general.getByRole("switch", { name: "Production" })).toHaveAttribute("aria-checked", "false");
  // Its footer shows once the form has changes.
  await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
});
