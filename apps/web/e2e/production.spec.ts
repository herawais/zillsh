import { expect, test, type Page } from "@playwright/test";
import {
  createInstance,
  instanceStatus,
  instanceTab,
  newDeveloper,
  newMember,
  odoo,
  saveInstance,
  sharedInstance,
  updateSucceeds,
} from "./helpers";
import { adminState } from "./test-user";

// Runs in the "production" project, after "instance": it makes "shop", which
// e2e/instances.spec.ts created, production, and copies it into a new instance,
// "shop-test", while no other playbook runs on the test server.

test.describe.configure({ mode: "serial" });

/** On an instance's Updates tab: opens the newest update, which `trigger` started. */
async function openNewestUpdate(page: Page, path: string, trigger: string) {
  await page.goto(`${path}/updates`);
  const newest = page.locator('[data-list="primary"] tbody tr').first();
  await expect(newest).toContainText(trigger);
  await newest.click();
}

test("an owner switches shop to production after a confirm that names what changes", async ({ page }) => {
  test.setTimeout(15 * 60_000);
  const shop = sharedInstance("shop");
  await page.goto(`${shop.path}/settings`);

  await page.getByRole("switch", { name: "Production" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Make shop production?" });
  await expect(dialog).toContainText("Its mail is sent for real, it is backed up daily");
  await expect(dialog).toContainText("restarts Odoo");
  await dialog.getByRole("button", { name: "Make it production" }).click();
  await expect(page.getByRole("status").filter({ hasText: "shop is production now." })).toBeVisible();
  await expect(page.locator("[data-record-header]").filter({ visible: true })).toContainText("Production");
  // Production's mail is sent, so it has no Mail tab.
  await expect(instanceTab(page, "Mail")).toHaveCount(0);

  await openNewestUpdate(page, shop.path, "Production");
  await updateSucceeds(page, 10);
});

test("a record made in production is copied, neutralized, into a new instance beside it", async ({ page }) => {
  // A new instance takes 4 to 6 minutes once the server has Odoo 17.0; a copy 1 or 2.
  test.setTimeout(30 * 60_000);
  const shop = sharedInstance("shop");
  const partner = `Copy check ${Date.now()}`;

  await test.step("create a record in production's Odoo", async () => {
    const production = odoo(shop.hostname, shop.id, shop.adminPassword);
    expect(production.create("res.partner", { name: partner })).toBeGreaterThan(0);
    expect(production.param("database.is_neutralized")).not.toBe("true");
  });

  const copy = await test.step("create shop-test on the same server", async () => {
    await page.goto(shop.path);
    const created = await createInstance(page, { name: "shop-test", server: "build-server" });
    saveInstance(created);
    await instanceStatus(page, "Running", 20);
    return created;
  });

  await test.step("copy shop's database into it, upgrading all modules", async () => {
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Copy database from…" }).click();
    const dialog = page.getByRole("dialog", { name: "Copy a database into shop-test" });
    await expect(dialog.getByRole("combobox", { name: "Copy from" })).toHaveValue(shop.id);
    await expect(dialog.getByRole("radio", { name: /Upgrade all modules/ })).toBeChecked();
    await expect(dialog).toContainText("shop-test's database and files are replaced");
    await dialog.getByRole("button", { name: "Replace shop-test's database" }).click();
    await updateSucceeds(page, 10);
    await expect(page.getByRole("region", { name: "Update", exact: true })).toContainText("Replaced by a copy of shop");
  });

  await test.step("shop-test holds production's record, neutralized, under shop's admin password", async () => {
    const copied = odoo(copy.hostname, copy.id, shop.adminPassword);
    expect(copied.count("res.partner", [["name", "=", partner]])).toBe(1);
    expect(copied.param("database.is_neutralized")).toBe("true");
  });
});

test("production has no Copy database from…; an admin can neither switch nor remove it; a developer loses its shell", async ({
  page,
  browser,
}) => {
  const shop = sharedInstance("shop");
  await page.goto(shop.path);
  await page.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem")).toHaveText(["Restart", "Back up now", "Remove instance…"]);
  await page.keyboard.press("Escape");

  const teamId = shop.path.split("/")[2];
  const other = await newMember(page, browser, teamId, { name: "Abe Admin", email: "abe@example.com" }, "admin");
  const adminPage = await other.newPage();
  await adminPage.goto(shop.path);
  await adminPage.getByRole("button", { name: "More actions" }).click();
  await expect(adminPage.getByRole("menuitem")).toHaveText(["Restart", "Back up now"]);
  await adminPage.keyboard.press("Escape");

  await instanceTab(adminPage, "Settings").click();
  await expect(adminPage.getByRole("switch", { name: "Production" })).toHaveAttribute("data-disabled");
  await expect(adminPage.getByText(/Only owners switch it/)).toBeVisible();
  await expect(adminPage.getByRole("region", { name: "Danger zone" })).toHaveCount(0);
  // The domain is theirs to change.
  await expect(adminPage.getByRole("textbox", { name: "Domain" })).toBeEditable();
  await other.close();

  const developer = await newDeveloper(page, browser, teamId, { name: "Devon Developer", email: "devon@example.com" });
  const devPage = await developer.newPage();
  await devPage.goto(shop.path);
  await expect(devPage.getByRole("heading", { level: 1, name: "shop" })).toBeVisible();
  await expect(instanceTab(devPage, "Logs")).toBeVisible();
  await expect(instanceTab(devPage, "Shell")).toHaveCount(0);
  await expect(instanceTab(devPage, "Mail")).toHaveCount(0);
  await developer.close();
});

test("an update started in another browser moves this page's status live, with a toast", async ({ page, browser }) => {
  test.setTimeout(15 * 60_000);
  const copy = sharedInstance("shop-test");
  await page.goto(copy.path);
  const lastUpdate = page.getByRole("region", { name: "Last update" });
  await expect(lastUpdate).toContainText("Succeeded");
  // A mark in the page that a reload would wipe, to prove none happened.
  await page.evaluate(() => ((window as unknown as { zillMark: boolean }).zillMark = true));

  await test.step("another browser updates shop-test", async () => {
    const other = await browser.newContext({ baseURL: process.env.ZILL_E2E_BASE_URL, storageState: adminState });
    const otherPage = await other.newPage();
    await otherPage.goto(copy.path);
    await otherPage.getByRole("button", { name: "Update now" }).click();
    await otherPage.getByRole("dialog", { name: "Update shop-test now" }).getByRole("button", { name: "Update now" }).click();
    await expect(otherPage.getByRole("region", { name: "Update", exact: true })).toBeVisible();
    await other.close();
  });

  const bar = lastUpdate.getByRole("progressbar", { name: "Update in progress" });
  await expect(bar).toBeVisible({ timeout: 2 * 60_000 });
  await expect(bar).not.toHaveAttribute("aria-valuenow"); // it never claims how far along it is
  await expect(lastUpdate).toContainText("Update now");
  await expect(lastUpdate.getByText("Succeeded", { exact: true })).toBeVisible({ timeout: 10 * 60_000 });
  await expect(bar).toHaveCount(0);
  const toast = page.getByRole("region", { name: "Updates" }).getByRole("listitem");
  await expect(toast.filter({ hasText: "shop-test" }).first()).toBeVisible();

  expect(new URL(page.url()).pathname).toBe(copy.path);
  expect(await page.evaluate(() => (window as unknown as { zillMark?: boolean }).zillMark)).toBe(true);
});

test("removing shop-test is only in the ⋯ menu and the danger zone, and opens the Instances list", async ({
  page,
}) => {
  test.setTimeout(10 * 60_000);
  const copy = sharedInstance("shop-test");
  await page.goto(copy.path);
  await expect(page.getByRole("button", { name: /Remove instance/ })).toHaveCount(0);

  await instanceTab(page, "Settings").click();
  const dangerZone = page.getByRole("region", { name: "Danger zone" });
  await expect(dangerZone.getByRole("button", { name: "Remove instance…" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Remove instance/ })).toHaveCount(1);

  await page.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem").last()).toHaveText("Remove instance…");
  await page.getByRole("menuitem", { name: "Remove instance…" }).click();
  // Not production: no name to type.
  const dialog = page.getByRole("alertdialog", { name: "Remove shop-test?" });
  await expect(dialog.getByRole("textbox")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Remove instance", exact: true }).click();
  await expect(page).toHaveURL(/\/instances$/);
  // A production instance's link reads "shop Production": its tag is in it.
  const row = (name: string) =>
    page.getByRole("row").filter({ has: page.getByRole("link", { name: new RegExp(`^${name}( Production)?$`) }) });
  await expect(row("shop-test")).toHaveCount(0, { timeout: 5 * 60_000 });
  await expect(row("shop")).toBeVisible();
});

test("removing a production instance asks for its name, typed", async ({ page }) => {
  const shop = sharedInstance("shop");
  await page.goto(shop.path);
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Remove instance…" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Remove shop?" });
  const confirm = dialog.getByRole("button", { name: "Remove instance", exact: true });
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("textbox", { name: "Type shop to confirm" }).fill("shop");
  await expect(confirm).toBeEnabled();
  // The later projects use shop: nothing is removed here.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
});
