import { expect, test } from "@playwright/test";

test("the home page shows the shell", async ({ page }) => {
  await page.goto("/");

  await expect(page).toHaveTitle("Zill");
  await expect(page.getByText("Zill", { exact: true })).toBeVisible();
  for (const name of ["Projects", "Servers", "Settings"]) {
    await expect(page.getByRole("button", { name })).toBeVisible();
  }
  await expect(page.getByRole("button", { name: "Toggle theme" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Welcome to Zill" })).toBeVisible();
});
