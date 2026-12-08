import { expect, test } from "@playwright/test";
import { addServer, newDeveloper, onTestServer, trustAndBootstrap } from "./helpers";

test("without its key installed, a server ends Unreachable, and deleting it removes it", async ({
  page,
}) => {
  test.setTimeout(4 * 60_000);
  await addServer(page, "no-key");
  await trustAndBootstrap(page, "no-key");

  await expect(page.getByText("Unreachable", { exact: true }).filter({ visible: true })).toBeVisible({
    timeout: 2 * 60_000,
  });
  await expect(page.getByLabel("Run log").filter({ visible: true })).toContainText(
    /UNREACHABLE|Permission denied/,
  );

  // In the server's danger zone (and its "⋯" menu), confirmed in a dialog.
  await page.getByRole("button", { name: "Delete server…" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete server", exact: true }).click();
  await expect(page).toHaveURL(/\/servers$/);
  await expect(page.getByRole("heading", { name: "Servers" })).toBeVisible();
  await expect(page.getByRole("link", { name: "no-key" })).toHaveCount(0);
});

test("an owner adds the test server, which bootstraps to Ready; a developer only looks", async ({
  page,
  browser,
}) => {
  test.setTimeout(15 * 60_000); // a fresh bootstrap takes about three minutes, up to ten

  await test.step("add the server, install its key over SSH, and confirm the host key", async () => {
    const publicKey = await addServer(page, "web-1");
    onTestServer("mkdir -p ~/.ssh && cat >> ~/.ssh/authorized_keys", `${publicKey}\n`);
    await trustAndBootstrap(page, "web-1");
  });
  const teamId = new URL(page.url()).pathname.split("/")[2];

  await test.step("the log grows on screen, and the server becomes Ready with its facts", async () => {
    const log = page.getByLabel("Run log").filter({ visible: true });
    const shown = async () => ((await log.textContent()) ?? "").replace("Waiting for output…", "").length;
    await expect.poll(shown, { timeout: 60_000 }).toBeGreaterThan(0);
    // A long task (installing Odoo's Python versions) prints nothing for a while, so compare at the end.
    const first = await shown();

    // A bootstrap is mostly downloads, which slow down while another test server on
    // this machine downloads too: the wait proves it reaches Ready, not how fast.
    await expect(page.getByText("Ready", { exact: true }).filter({ visible: true })).toBeVisible({
      timeout: 10 * 60_000,
    });
    expect(await shown()).toBeGreaterThan(first);
    for (const label of ["Ubuntu", "PostgreSQL", "Nginx", "uv"]) {
      const fact = page.locator("dt", { hasText: new RegExp(`^${label}$`) }).locator("+ dd");
      await expect(fact).toHaveText(/\d/);
    }
  });

  await test.step("the servers list searches by name, and \"/\" focuses the search", async () => {
    await page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Servers" }).click();
    await expect(page.getByRole("heading", { name: "Servers" })).toBeVisible();
    await page.keyboard.press("/");
    const search = page.getByRole("searchbox", { name: "Search servers" });
    await expect(search).toBeFocused();
    await page.keyboard.type("no-such-server");
    await expect(page.getByText("No servers match the search.").filter({ visible: true })).toBeVisible();
    await search.fill("web");
    await expect(page.getByRole("link", { name: "web-1" })).toBeVisible();
    // The API searched and counted: the pager shows its total for the search.
    await expect(page).toHaveURL(/[?&]q=web(&|$)/);
    await expect(page.locator("[data-pager]").filter({ visible: true })).toContainText("1–1 of 1");
    await expect(page.getByRole("button", { name: "Actions for web-1" })).toBeVisible();
  });

  await test.step("a developer sees the server but no add, bootstrap or delete controls", async () => {
    const other = await newDeveloper(page, browser, teamId, {
      name: "Devi Developer",
      email: "devi@example.com",
    });
    const devPage = await other.newPage();
    await devPage.goto(`/teams/${teamId}/servers`);
    await expect(devPage.getByRole("link", { name: "web-1" })).toBeVisible();
    await expect(devPage.getByRole("link", { name: "Add server" })).toHaveCount(0);
    await expect(devPage.getByRole("button", { name: "Actions for web-1" })).toHaveCount(0);
    await devPage.getByRole("link", { name: "web-1" }).click();
    await expect(devPage.getByRole("heading", { name: "Facts" })).toBeVisible();
    // The servers list stays in the DOM, hidden, with its own "Ready".
    await expect(devPage.getByText("Ready", { exact: true }).filter({ visible: true })).toBeVisible();
    await expect(
      devPage.getByRole("button", { name: /Bootstrap|Delete|Check connection|More actions/ }),
    ).toHaveCount(0);
    await other.close();
  });
});
