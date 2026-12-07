import { expect, test as setup } from "@playwright/test";
import { admin, adminState } from "./test-user";

setup("a fresh install leads to /setup, which creates the account and logs in", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL("/setup");

  await page.getByLabel("Name", { exact: true }).fill(admin.name);
  await page.getByLabel("Email", { exact: true }).fill(admin.email);
  await page.getByLabel("Password", { exact: true }).fill(admin.password);
  await page.getByLabel("Confirm password").fill(admin.password);
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page).toHaveURL("/");
  await expect(page.getByRole("button", { name: admin.name })).toBeVisible();
  await page.context().storageState({ path: adminState });
});
