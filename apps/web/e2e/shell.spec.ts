import { expect, test } from "@playwright/test";
import { admin, firstTeam, teamUrl, teamPathOf } from "./test-user";

test("the home page opens the first team under the header", async ({ page }) => {
  await page.goto("/");

  await expect(page).toHaveURL(teamUrl);
  await expect(page.getByRole("link", { name: "Zillsh", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: `Team ${firstTeam}` })).toBeVisible();
  const sections = page.getByRole("navigation", { name: "Main" });
  for (const name of ["Overview", "Instances", "Servers", "Activity", "Settings"]) {
    await expect(sections.getByRole("link", { name })).toBeVisible();
  }
  // A team opens on its Overview: its lists, or, while it is empty, where to start
  // (e2e/servers.spec.ts adds this team's first server meanwhile).
  await expect(sections.getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
  await expect(
    page.getByRole("heading", { name: "Needs attention" }).or(page.getByRole("region", { name: "Get started" })),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Notifications" })).toBeVisible();

  // Every team is listed at /teams, from the switcher's All teams.
  await page.getByRole("button", { name: `Team ${firstTeam}` }).click();
  await page.getByRole("menuitem", { name: "All teams" }).click();
  await expect(page).toHaveURL("/teams");
  await expect(page.getByRole("heading", { name: "Teams" })).toBeVisible();
  await expect(page.getByRole("link", { name: firstTeam, exact: true })).toBeVisible();

  // The theme is in the user menu.
  await page.getByRole("button", { name: admin.name }).click();
  await page.getByRole("menuitemradio", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await page.getByRole("menuitemradio", { name: "Light" }).click();
  await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
});

test("the old Members and Settings URLs open the team's settings tabs", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(teamUrl);
  const teamPath = teamPathOf(page.url());

  await page.goto(`${teamPath}/members`);
  await expect(page).toHaveURL(`${teamPath}/settings/members`);
  await expect(page.getByRole("link", { name: "Members" })).toHaveAttribute("aria-current", "page");

  await page.goto(`${teamPath}/settings`);
  await expect(page).toHaveURL(`${teamPath}/settings/general`);
  await expect(page.getByRole("heading", { name: "Team settings" })).toBeVisible();
  await expect(page.getByRole("link", { name: "General" })).toHaveAttribute("aria-current", "page");
});
