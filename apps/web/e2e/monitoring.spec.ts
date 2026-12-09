import { expect, test, type Page } from "@playwright/test";
import { addServer, deployBranch, onTestServer, trustAndBootstrap } from "./helpers";
import { teamUrl, teamPathOf } from "./test-user";

// Runs in the "monitor" project, after "deploy": it bootstraps the test server too,
// so it runs alone. The test server's "web-1", which e2e/servers.spec.ts bootstrapped,
// has been collecting readings since.

/** A team of its own, so its notifications and settings touch no other spec. */
async function newTeam(page: Page, name: string) {
  await page.goto("/teams/new");
  // Type once the form is hydrated, or it takes the name for its starting value and
  // keeps Create team disabled. The header's switcher is enabled once it is.
  await expect(page.getByRole("button", { name: "Choose a team" })).toBeEnabled();
  await page.getByRole("textbox", { name: "Team name" }).fill(name);
  await page.getByRole("button", { name: "Create team" }).click();
  await expect(page).toHaveURL(teamUrl);
  await expect(page.getByRole("button", { name: `Team ${name}` })).toBeVisible();
}

test("after a minute of collection, the test server's page shows a memory chart with data", async ({
  page,
}) => {
  test.setTimeout(5 * 60_000);
  await page.goto("/");
  await page.getByRole("link", { name: "Servers" }).click();
  await page.getByRole("link", { name: "web-1" }).click();
  await expect(page.getByRole("heading", { name: "Metrics" })).toBeVisible();

  // The page asks for readings every minute; the collector takes one every minute.
  const memory = page.getByRole("figure", { name: "Memory" });
  await expect(memory).toBeVisible({ timeout: 3 * 60_000 });
  // Drawn: the curve once there are several readings, dots while there are one or two.
  await expect(memory.locator("svg .recharts-area-curve, svg .recharts-area-dot").first()).toBeVisible();
  await expect(memory).toContainText(/Now \d+%, [\d.]+ GB of [\d.]+ GB/);

  await page.getByRole("button", { name: "Show as a table" }).click();
  await expect(page.getByRole("columnheader", { name: "Memory" })).toBeVisible();
  await expect(page.getByRole("cell", { name: /^\d+%, [\d.]+ GB of [\d.]+ GB$/ }).first()).toBeVisible();
});

test("a failed build shows a notification in the bell; marking it read clears the count", async ({
  page,
}) => {
  test.setTimeout(15 * 60_000); // a bootstrap (up to ten minutes) and a failed build
  await newTeam(page, "Watch");
  const teamPath = teamPathOf(page.url());
  const bell = (name: string | RegExp) => page.getByRole("button", { name });
  await expect(bell("Notifications")).toBeVisible();

  await test.step("the team gets a base domain and a ready server", async () => {
    await page.getByRole("link", { name: "Settings" }).click();
    await page.getByRole("textbox", { name: "Base domain" }).fill("zill.test");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Saved.").filter({ visible: true })).toBeVisible();

    const publicKey = await addServer(page, "watch-server", teamPath);
    onTestServer("mkdir -p ~/.ssh && cat >> ~/.ssh/authorized_keys", `${publicKey}\n`);
    await trustAndBootstrap(page, "watch-server");
    // A bootstrap is mostly downloads, which slow down while another test server on
    // this machine downloads too: the wait proves it reaches Ready, not how fast.
    await expect(page.getByText("Ready", { exact: true }).filter({ visible: true })).toBeVisible({
      timeout: 10 * 60_000,
    });
  });

  await test.step("a build fails: its project's deploy key was never authorized", async () => {
    await page.getByRole("link", { name: "Projects" }).click();
    await page.getByRole("link", { name: "New project" }).click();
    await page.getByRole("textbox", { name: "Name", exact: true }).fill("unauthorized-addons");
    await page.getByRole("textbox", { name: "Git URL" }).fill("git@testserver:/srv/git/sample_addons.git");
    await page.getByRole("combobox", { name: "Odoo version" }).selectOption("17.0");
    await page.getByRole("button", { name: "Create project" }).click();
    await page.getByRole("link", { name: "Open the project" }).click();
    await deployBranch(page, "main");
    await expect(page.getByText("Failed", { exact: true }).filter({ visible: true })).toBeVisible({
      timeout: 3 * 60_000,
    });
  });

  await expect(bell("Notifications, 1 unread")).toBeVisible({ timeout: 60_000 }); // asks every 30 s
  await bell("Notifications, 1 unread").click();
  const dialog = page.getByRole("dialog", { name: "Notifications" });
  await expect(dialog.getByText("Build of main on unauthorized-addons failed")).toBeVisible();
  await dialog.getByRole("button", { name: "Mark read" }).click();
  await expect(bell("Notifications")).toBeVisible();
  await expect(bell(/unread/)).toHaveCount(0);
});

test("saving a webhook URL shows its secret once", async ({ page }) => {
  await newTeam(page, "Webhooks");
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("link", { name: "Notifications" }).click();
  await page.getByRole("textbox", { name: "Webhook URL" }).fill("https://hooks.example.com/zill");
  await page.getByRole("button", { name: "Save", exact: true }).click();

  const secret = page.getByRole("textbox", { name: "Webhook secret" });
  await expect(secret).toHaveValue(/\S{16,}/);

  // Afterwards the URL is shown, the secret never again.
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Webhook URL" })).toHaveValue("https://hooks.example.com/zill");
  await expect(page.getByRole("textbox", { name: "Webhook secret" })).toHaveCount(0);
});
