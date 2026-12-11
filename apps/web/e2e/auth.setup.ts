import { expect, test as setup, type Page } from "@playwright/test";
import { admin, adminState, firstTeam, teamUrl } from "./test-user";

// Screenshots of the setup page's three states, for the owner (git-ignored).
// Transitions finish first, such as the button's fade as it becomes enabled.
const shot = (page: Page, state: string) =>
  page.screenshot({ path: `test-results/setup/${state}.png`, animations: "disabled" });

/** A setup page without a usable link: its title, how to get a new link, and no form. */
async function expectNoForm(page: Page, title: string) {
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  await expect(page.getByText("exec api node dist/cli.js setup-token")).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Create account" })).toHaveCount(0);
}

setup("a fresh install leads to /setup, then to creating the first team", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL("/setup");

  // Without the installer's link, and with a wrong one.
  await expectNoForm(page, "Open the setup link the installer printed");
  await shot(page, "no-token");
  await page.goto("/setup?token=not-the-token");
  await expectNoForm(page, "This setup link is invalid or has expired");
  await shot(page, "invalid-token");

  // The link: its token comes from ZILL_SETUP_TOKEN, as the dev API's does (compose.dev.yml).
  await page.goto(`/setup?token=${process.env.ZILL_SETUP_TOKEN}`);
  await expect(page.getByRole("heading", { name: "Set up Zillsh" })).toBeVisible();
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute("content", "no-referrer");
  await expect(page.getByRole("button", { name: "Create account" })).toBeEnabled();
  await shot(page, "valid-token");

  await page.getByRole("textbox", { name: "Name", exact: true }).fill(admin.name);
  await page.getByRole("textbox", { name: "Email" }).fill(admin.email);
  await page.getByLabel("Password", { exact: true }).fill(admin.password);
  await page.getByLabel("Confirm password").fill(admin.password);
  await page.getByRole("button", { name: "Create account" }).click();

  // Logged in, with no team yet: asked for one.
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("button", { name: admin.name })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Create your first team" })).toBeVisible();

  await page.getByRole("textbox", { name: "Team name" }).fill(firstTeam);
  await page.getByRole("button", { name: "Create team" }).click();

  // A team opens on its Overview, which says where to start while it is empty.
  await expect(page).toHaveURL(teamUrl);
  await expect(page.getByRole("heading", { name: "Overview", level: 1 })).toBeVisible();
  await expect(page.getByRole("region", { name: "Get started" })).toBeVisible();
  await expect(page.getByRole("button", { name: `Team ${firstTeam}` })).toBeVisible();
  await page.context().storageState({ path: adminState });
});
