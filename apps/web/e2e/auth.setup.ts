import { expect, test as setup } from "@playwright/test";
import { admin, adminState, firstTeam, teamUrl } from "./test-user";

setup("a fresh install leads to /setup, then to creating the first team", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL("/setup");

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

  // A team opens on its Projects list.
  await expect(page).toHaveURL(teamUrl);
  await expect(page.getByRole("heading", { name: "Projects", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: `Team ${firstTeam}` })).toBeVisible();
  await page.context().storageState({ path: adminState });
});
