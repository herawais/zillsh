import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import {
  addServer,
  attachRepository,
  createInstance,
  instanceStatus,
  instanceTab,
  newDeveloper,
  onTestServer,
  sampleAddons,
  saveInstance,
  sharedInstance,
  trustAndBootstrap,
  updateSucceeds,
} from "./helpers";
import { teamUrl } from "./test-user";

// Runs in the "instances" project, after "chromium": e2e/servers.spec.ts bootstraps the
// same test server, and two bootstraps at once would fight over its package manager.
// It leaves "shop", a 17.0 instance with demo data and the fixture repository
// deployed, which the later projects use (e2e/.auth/instance-shop.json).

// T-018's fixture repository on the test server (see infra/ansible/AGENTS.md).
const fixtureUrl = "git@testserver:/srv/git/sample_addons.git";

// shop's host name resolves nowhere; the browser reaches it through the test server's
// Nginx, like `curl -H 'Host: …' http://testserver` does.
test.use({ launchOptions: { args: ["--host-resolver-rules=MAP shop.zill.test testserver"] } });
test.describe.configure({ mode: "serial" });

test("an owner bootstraps the test server and creates an instance, seeing its admin login once", async ({ page }) => {
  // The bootstrap takes up to ten minutes; a server's first Odoo 17.0 takes 10 to 17
  // more: it clones Odoo and compiles libsass (no aarch64 wheel for Python 3.10).
  test.setTimeout(40 * 60_000);

  await test.step("set the team's base domain", async () => {
    await page.goto("/");
    await expect(page).toHaveURL(teamUrl);
    await page.getByRole("link", { name: "Settings" }).click();
    await page.getByRole("textbox", { name: "Base domain" }).fill("zill.test");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Saved.").filter({ visible: true })).toBeVisible();
  });

  await test.step("add and bootstrap the test server", async () => {
    const publicKey = await addServer(page, "build-server");
    onTestServer("mkdir -p ~/.ssh && cat >> ~/.ssh/authorized_keys", `${publicKey}\n`);
    await trustAndBootstrap(page, "build-server");
    // A bootstrap is mostly downloads, which slow down while another test server on
    // this machine downloads too: the wait proves it reaches Ready, not how fast.
    await expect(page.getByText("Ready", { exact: true }).filter({ visible: true })).toBeVisible({
      timeout: 10 * 60_000,
    });
  });

  await test.step("create shop, with demo data, and keep its admin login", async () => {
    const shop = await createInstance(page, { name: "shop", server: "build-server", demo: true });
    saveInstance(shop);
    await expect(page.locator("[data-record-header]").filter({ visible: true })).toContainText("Community");
    await expect(page.getByRole("link", { name: "http://shop.zill.test" })).toBeVisible();
  });

  await test.step("its creation runs as an update, and it ends Running", async () => {
    await instanceTab(page, "Updates").click();
    const creation = page.getByRole("row").filter({ hasText: "Creation" });
    await expect(creation).toHaveCount(1);
    await creation.click();
    const log = page.getByLabel("Update log").filter({ visible: true });
    const shown = async () => ((await log.textContent()) ?? "").replace("Waiting for output…", "").length;
    await expect.poll(shown, { timeout: 2 * 60_000 }).toBeGreaterThan(0);
    // A long task (cloning Odoo) prints nothing for minutes, so compare at the end.
    const first = await shown();
    await updateSucceeds(page, 25);
    expect(await shown()).toBeGreaterThan(first);
    await instanceStatus(page, "Running", 1);
  });

  await test.step("the instance serves Odoo's login page through the test server's Nginx", async () => {
    const login = execFileSync("curl", ["-s", "-H", "Host: shop.zill.test", "http://testserver/web/login"]);
    expect(login.toString()).toMatch(/name="login"/);
  });
});

test("attaching the fixture shows its deploy key and webhook; Deploy it brings it in", async ({ page }) => {
  test.setTimeout(20 * 60_000);
  const shop = sharedInstance("shop");
  await page.goto(`${shop.path}/repositories`);
  await expect(page.getByText(/No repository yet/).filter({ visible: true })).toBeVisible();

  const access = await attachRepository(page, { url: fixtureUrl, updateOnPush: true });
  await expect(access).toContainText("Add it to the repository as a read-only deploy key (GitHub: Settings → Deploy keys).");
  await expect(access.getByRole("textbox", { name: "Webhook URL" })).toHaveValue(
    /\/api\/webhooks\/repositories\/[0-9a-z-]+$/,
  );
  await expect(access.getByRole("textbox", { name: "Webhook secret" })).toHaveValue(/\S{16,}/);
  await expect(access).toContainText("Content type application/json, push events only.");

  // The fixture's git server lets the instance fetch with the key Zillsh shows.
  const head = sampleAddons("publish");
  sampleAddons("authorize", await access.getByRole("textbox", { name: "Deploy key" }).inputValue());

  await access.getByRole("button", { name: "Deploy it" }).click();
  await updateSucceeds(page, 15);
  await expect(page.getByRole("row").filter({ hasText: "sample_addons" })).toContainText(head.slice(0, 12));

  await instanceTab(page, "Repositories").click();
  const row = page.getByRole("row").filter({ hasText: "sample_addons" });
  await expect(row).toContainText(head.slice(0, 7));
  await expect(row).toContainText("Addons");
  await expect(row).toContainText("main");
  await expect(row).toContainText("On");
  await expect(row).not.toContainText("Not deployed yet");
});

test("Update now asks which modules to upgrade, and the update reports the ones it skipped", async ({ page }) => {
  test.setTimeout(15 * 60_000);
  const shop = sharedInstance("shop");
  const head = sampleAddons("commit", "A second commit");
  await page.goto(shop.path);

  await page.getByRole("button", { name: "Update now" }).click();
  const dialog = page.getByRole("dialog", { name: "Update shop now" });
  await expect(dialog).toContainText("restarts Odoo");
  await expect(dialog.getByRole("radio", { name: /Don't upgrade modules/ })).toBeChecked();
  await dialog.getByRole("radio", { name: /Upgrade these modules/ }).click();
  await dialog.getByRole("textbox", { name: "Modules to upgrade" }).fill("zill_sample");
  await dialog.getByRole("button", { name: "Update now" }).click();

  await updateSucceeds(page, 10);
  const summary = page.getByRole("region", { name: "Update", exact: true });
  await expect(summary).toContainText("Update now");
  await expect(summary).toContainText("zill_sample");
  // The fixture's module is not installed in shop's database: upgrades never install.
  await expect(summary).toContainText("Not installed, so not upgraded: zill_sample");

  await instanceTab(page, "Updates").click();
  const rows = page.locator('[data-list="primary"] tbody tr');
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText(head.slice(0, 7));
  await expect(rows.first()).toContainText("A second commit");
  await expect(rows.first()).toContainText("zill_sample");
});

test("Open Odoo opens shop's login page, where its admin login works", async ({ page }) => {
  const shop = sharedInstance("shop");
  await page.goto(shop.path);
  const opened = page.waitForEvent("popup");
  await page.locator("[data-page-actions]").getByRole("link", { name: "Open Odoo" }).click();
  const odooPage = await opened;
  // Without a session, Odoo sends / on to its login page.
  await expect(odooPage).toHaveURL(/^http:\/\/shop\.zill\.test\/web\/login/);
  await odooPage.locator('input[name="login"]').fill("admin");
  await odooPage.locator('input[name="password"]').fill(shop.adminPassword);
  await odooPage.locator('button[type="submit"]').first().click();
  await expect(odooPage).toHaveURL(/\/(web|odoo)(\b|\/|#|\?)/);
  await expect(odooPage.locator('input[name="password"]')).toHaveCount(0);
  await odooPage.close();
});

test("the Instances list shows shop as a row, and as a card once chosen, which it remembers", async ({ page }) => {
  const shop = sharedInstance("shop");
  const list = shop.path.replace(/\/[^/]+$/, "");
  await page.goto(list);
  const row = page.getByRole("row").filter({ has: page.getByRole("link", { name: "shop", exact: true }) });
  await expect(row).toContainText("Running");
  await expect(row).toContainText("build-server");
  await expect(row).toContainText("17.0");
  const view = page.locator("[data-page-bar]").getByRole("group", { name: "View" });
  await expect(view.getByRole("button", { name: "List" })).toHaveAttribute("aria-pressed", "true");

  await view.getByRole("button", { name: "Cards" }).click();
  await expect(page).toHaveURL(/\?view=cards$/);
  const card = page.getByRole("article", { name: "shop" });
  await expect(card.getByRole("list", { name: "Where it runs" }).getByRole("listitem")).toHaveText([
    "build-server",
    "Odoo 17.0",
    "shop.zill.test",
  ]);
  await expect(card).toContainText("Running");
  await expect(card).toContainText("Community");
  await expect(card).toContainText("main, updated");
  await expect(card.getByRole("link", { name: "Mail" })).toHaveAttribute("href", `${shop.path}/mail`);
  await expect(card.getByRole("link", { name: "Open Odoo" })).toHaveAttribute("href", "http://shop.zill.test");

  // The choice is kept: the list opens as cards; a ?view= in the URL wins.
  await page.goto(list);
  await expect(page.getByRole("article", { name: "shop" })).toBeVisible();
  await page.goto(`${list}?view=list`);
  await expect(row).toBeVisible();
  await page.goto(list);
  await view.getByRole("button", { name: "List" }).click();
  await expect(page).toHaveURL(list);
  await row.getByRole("link", { name: "shop", exact: true }).click();
  await expect(page).toHaveURL(shop.path);
});

test("a developer sees the instance and its repositories, but changes nothing", async ({ page, browser }) => {
  const shop = sharedInstance("shop");
  await page.goto(shop.path);
  const teamId = shop.path.split("/")[2];
  const other = await newDeveloper(page, browser, teamId, { name: "Dana Developer", email: "dana@example.com" });
  const devPage = await other.newPage();

  await devPage.goto(`/teams/${teamId}/instances`);
  await expect(devPage.getByRole("link", { name: "shop", exact: true })).toBeVisible();
  await expect(devPage.getByRole("link", { name: "New instance" })).toHaveCount(0);
  await devPage.getByRole("link", { name: "shop", exact: true }).click();
  await expect(devPage.getByRole("heading", { level: 1, name: "shop" })).toBeVisible();
  await expect(devPage.locator("[data-primary-action]")).toHaveText("Open Odoo");
  await expect(devPage.getByRole("button", { name: "Update now" })).toHaveCount(0);
  await expect(devPage.getByRole("button", { name: "More actions" })).toHaveCount(0);

  await instanceTab(devPage, "Repositories").click();
  await expect(devPage.getByRole("row").filter({ hasText: "sample_addons" })).toBeVisible();
  await expect(devPage.getByRole("button", { name: "Attach repository" })).toHaveCount(0);
  await expect(devPage.getByRole("button", { name: /^(Move|Actions for) / })).toHaveCount(0);
  await other.close();
});
