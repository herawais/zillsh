import { expect, test, type Locator, type Page } from "@playwright/test";
import { newDeveloper, sessionOf, sharedInstance } from "./helpers";
import { firstRowLink, teamPath } from "./pages";
import { admin } from "./test-user";

// Runs in the "login-as" project, after "tools" (T-108): "Log in as…" on an instance's page
// header, its dialog, and the new tab it opens in Odoo, logged in as the user picked.
//
// shop's host name resolves nowhere, and after e2e/domains.spec.ts it answers over HTTPS
// with the fake certbot's certificate: for this project only, playwright.config.ts maps
// the name to the test server and accepts the certificate, so the new tab lands in Odoo.

test.describe.configure({ mode: "serial" });

const shop = () => sharedInstance("shop");
const teamId = () => shop().path.split("/")[2];
const actions = (page: Page) => page.locator("[data-page-actions]").filter({ visible: true });

/** shop's dialog, opened from its page header once the users are read. */
async function openDialog(page: Page) {
  await page.goto(shop().path);
  const button = actions(page).getByRole("button", { name: "Log in as…" });
  await expect(button).toBeEnabled(); // hydrated, and the instance can make a link
  await button.click();
  return usersRead(page);
}

async function usersRead(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Log in to shop as…" });
  await expect(dialog.getByRole("status")).toHaveCount(0, { timeout: 60_000 }); // "Reading the users…"
  await expect(dialog.getByRole("listbox", { name: "Users" })).toBeVisible();
  return dialog;
}

/** Log in: the new tab, opened by the click, lands in Odoo's /web; the dialog closes. */
async function logIn(page: Page, dialog: Locator) {
  const opened = page.waitForEvent("popup");
  await dialog.getByRole("button", { name: "Log in", exact: true }).click();
  const odoo = await opened;
  await expect(dialog).toBeHidden();
  await odoo.waitForURL(/^https?:\/\/shop\.zill\.test\/web(?:[/?#]|$)/, { timeout: 60_000 });
  return odoo;
}

test("an owner logs in to shop as admin, then from ⌘K as a second user, each in a new tab; Activity has both", async ({
  page,
}) => {
  test.setTimeout(5 * 60_000);
  // The link is a secret until used: never on the dashboard's console or in its address bar.
  const logged: string[] = [];
  page.on("console", (message) => logged.push(message.text()));

  const dialog = await openDialog(page);
  const users = dialog.getByRole("listbox", { name: "Users" }).getByRole("option");
  // admin first, and selected; the demo data's portal user marked so.
  await expect(users.first()).toHaveText("Mitchell Admin, admin");
  await expect(users.first()).toHaveAttribute("aria-selected", "true");
  await expect(users.filter({ hasText: "Joel Willis" })).toContainText("Portal");
  await expect(users.filter({ hasText: "Marc Demo" })).not.toContainText("Portal");
  await expect(dialog).toContainText("The login is recorded in Activity, under your name.");

  await test.step("as admin", async () => {
    const odoo = await logIn(page, dialog);
    expect(await sessionOf(odoo)).toEqual({ uid: 2, username: "admin" });
    // Odoo's own web client, logged in: no login form.
    await expect(odoo.locator('input[name="password"]')).toHaveCount(0);
    await odoo.close();
  });

  await test.step("from ⌘K, as Marc Demo, found by a search and chosen with Enter", async () => {
    await page.keyboard.press("ControlOrMeta+k");
    const menu = page.getByRole("dialog", { name: "Command menu" });
    await menu.getByRole("combobox").fill("log in");
    await expect(menu.getByRole("option", { name: "Log in as…" })).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    const again = await usersRead(page);
    const search = again.getByRole("combobox", { name: "Search users" });
    await expect(search).toBeFocused();
    await search.fill("demo");
    await expect(again.getByRole("option", { selected: true })).toHaveText("Marc Demo, demo");
    const opened = page.waitForEvent("popup");
    await page.keyboard.press("Enter");
    const odoo = await opened;
    await expect(again).toBeHidden();
    await odoo.waitForURL(/^https?:\/\/shop\.zill\.test\/web(?:[/?#]|$)/, { timeout: 60_000 });
    const session = await sessionOf(odoo);
    expect(session.username).toBe("demo");
    expect(session.uid).not.toBe(2);
    await odoo.close();
  });

  expect(page.url()).not.toContain("token");
  expect(logged.filter((text) => text.includes("zillsh/login") || text.includes("token="))).toEqual([]);

  await test.step("Activity has a line for each, by the owner, linking to shop", async () => {
    await page.goto(`/teams/${teamId()}/activity`);
    for (const login of ["admin", "demo"]) {
      const line = page.getByRole("link", { name: `${admin.name} logged in to shop as ${login}`, exact: true }).first();
      await expect(line).toBeVisible();
      await expect(line).toHaveAttribute("href", shop().path);
    }
  });
});

test("on a phone, Log in as… is the first item of the header's ⋯, and the header fits", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(shop().path);
  await expect(page.getByRole("heading", { level: 1, name: "shop" })).toBeVisible();
  await expect(actions(page).getByRole("button", { name: "Log in as…" })).toHaveCount(0);
  const more = actions(page).getByRole("button", { name: "More actions" });
  await expect(more).toBeEnabled();
  await more.click();
  await expect(page.getByRole("menuitem").first()).toHaveText("Log in as…");
  await page.getByRole("menuitem", { name: "Log in as…" }).click();
  await usersRead(page);
  await page.keyboard.press("Escape");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, "nothing overflows sideways at 390px").toBeLessThanOrEqual(0);
});

test("a developer has no Log in as…, in the header or in ⌘K, and the API refuses them the users", async ({ page, browser }) => {
  await page.goto(shop().path);
  const developer = await newDeveloper(page, browser, teamId(), { name: "Lia Login", email: "lia@example.com" });
  const devPage = await developer.newPage();
  await devPage.goto(shop().path);
  await expect(devPage.getByRole("heading", { level: 1, name: "shop" })).toBeVisible();
  await expect(actions(devPage).getByRole("link", { name: "Open Odoo" })).toBeVisible();
  await expect(actions(devPage).getByRole("button", { name: "Log in as…" })).toHaveCount(0);

  const menu = devPage.getByRole("dialog", { name: "Command menu" });
  // ⌘K once the page has hydrated: press again until it opens.
  await expect(async () => {
    await devPage.keyboard.press("ControlOrMeta+k");
    await expect(menu).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await expect(menu.getByRole("option", { name: "Open Odoo" })).toBeVisible();
  await expect(menu.getByRole("option", { name: "Log in as…" })).toHaveCount(0);
  await menu.getByRole("combobox").fill("log in");
  await expect(menu.getByRole("option", { name: "Log in as…" })).toHaveCount(0);

  const users = await devPage.request.get(`/api/teams/${teamId()}/instances/${shop().id}/odoo-users`);
  expect(users.status()).toBe(403);
  await developer.close();
});

test("while an instance can't make a link, Log in as… is disabled and says why, by mouse, keyboard and screen reader", async ({
  page,
}) => {
  // watch (e2e/monitoring.spec.ts): its last update failed, so links wait for its next deploy or restart.
  const watch = await firstRowLink(page, `${await teamPath(page, "Watch")}/instances`);
  const answer = await page.request.get(`/api${watch}`);
  const { loginLinks } = (await answer.json()) as { loginLinks: { available: boolean; code: string; reason: string } };
  expect(loginLinks).toEqual({
    available: false,
    code: "not_ready",
    reason: "Available after the instance's next deploy or restart",
  });

  await page.goto(watch);
  const button = actions(page).getByRole("button", { name: "Log in as…" });
  await expect(button).toBeDisabled();
  await expect(button).toHaveAccessibleDescription(loginLinks.reason);
  const tooltip = page.locator('[data-slot="tooltip-content"][data-open]');

  // The mouse shows its reason, and a click does nothing. (Mouse first: after
  // Escape closes it, a hover on the same button opens it again only once the
  // pointer has left.)
  await button.hover();
  await expect(tooltip).toHaveText(loginLinks.reason);
  await button.click({ force: true });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.mouse.move(5, 890);
  await expect(tooltip).toHaveCount(0);

  // So does the keyboard.
  await actions(page).getByRole("button", { name: "Update now" }).focus();
  await page.keyboard.press("Tab");
  await expect(button).toBeFocused();
  await expect(tooltip).toHaveText(loginLinks.reason);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(tooltip).toHaveCount(0);
});
