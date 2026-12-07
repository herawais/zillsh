import { expect, test } from "@playwright/test";
import { admin, firstTeam, teamUrl } from "./test-user";

test("the home page opens the first team inside the shell", async ({ page }) => {
  await page.goto("/");

  await expect(page).toHaveURL(teamUrl);
  await expect(page.getByText("Zill", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: `Team ${firstTeam}` })).toBeVisible();
  await expect(page.getByRole("button", { name: "Projects" })).toBeDisabled();
  for (const name of ["Servers", "Members", "Settings"]) {
    await expect(page.getByRole("link", { name })).toBeVisible();
  }
  await expect(page.getByRole("button", { name: "Toggle theme" })).toBeVisible();
  await expect(page.getByRole("button", { name: admin.name })).toBeVisible();
});
