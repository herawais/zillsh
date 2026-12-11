import { expect, test } from "@playwright/test";
import { admin, firstTeam, teamUrl, teamPathOf } from "./test-user";

test("the home page opens the first team, with the sidebar beside it and the top bar above it", async ({ page }) => {
  await page.goto("/");

  await expect(page).toHaveURL(teamUrl);
  const sidebar = page.getByRole("complementary", { name: "Sidebar" });
  const topBar = page.getByRole("banner", { name: "Top bar" });
  await expect(sidebar.getByRole("button", { name: `Team ${firstTeam}` })).toBeVisible();
  // The search, Live, the bell and the user menu are the top bar's, not the sidebar's.
  await expect(topBar.getByRole("button", { name: /Search or jump to/ })).toBeVisible();
  await expect(topBar.getByRole("status")).toHaveText("Live");
  await expect(topBar.getByRole("button", { name: /^Notifications/ })).toBeVisible();
  await expect(topBar.getByRole("button", { name: admin.name })).toBeVisible();
  for (const name of [/Search or jump to/, /^Notifications/, admin.name]) {
    await expect(sidebar.getByRole("button", { name })).toHaveCount(0);
  }
  await expect(sidebar.getByRole("status")).toHaveCount(0);
  const sections = sidebar.getByRole("navigation", { name: "Main" });
  for (const name of ["Overview", "Instances", "Servers", "Activity", "Settings"]) {
    await expect(sections.getByRole("link", { name })).toBeVisible();
  }
  // A team opens on its Overview: its lists, or, while it is empty, where to start
  // (e2e/servers.spec.ts adds this team's first server meanwhile).
  await expect(sections.getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
  await expect(
    page.getByRole("heading", { name: "Needs attention" }).or(page.getByRole("region", { name: "Get started" })),
  ).toBeVisible();
  // The page bar's crumb is the page's title; the sidebar names the team.
  await expect(page.locator("[data-page-bar]").getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();

  // It collapses to its icons with [, and stays so after a reload. (Its button at the
  // foot is under next dev's own badge here; the unit tests click it.)
  await page.locator("body").press("[");
  await expect(sidebar).toHaveCSS("width", "48px");
  // The top bar starts at the sidebar's edge, wherever it is.
  await expect.poll(async () => (await topBar.boundingBox())?.x).toBe(48);
  await page.reload();
  await expect(sidebar).toHaveCSS("width", "48px");
  await expect(sidebar.getByRole("button", { name: "Expand sidebar" })).toBeAttached();
  await page.locator("body").press("[");
  await expect(sidebar).toHaveCSS("width", "224px");

  // Every team is listed at /teams, from the switcher's All teams.
  await page.getByRole("button", { name: `Team ${firstTeam}` }).click();
  await page.getByRole("menuitem", { name: "All teams" }).click();
  await expect(page).toHaveURL("/teams");
  await expect(page.getByRole("heading", { level: 1, name: "Teams" })).toBeVisible();
  // Outside a team: the same shell, without the team's sections, Live or the bell.
  await expect(sections.getByRole("link")).toHaveCount(0);
  await expect(page.getByRole("link", { name: firstTeam, exact: true })).toBeVisible();
  await expect(topBar.getByRole("button", { name: /^Notifications/ })).toHaveCount(0);

  // The theme is in the user menu, the top bar's avatar.
  await topBar.getByRole("button", { name: admin.name }).click();
  await page.getByRole("menuitemradio", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await page.getByRole("menuitemradio", { name: "Light" }).click();
  await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
});

test("below 1024px the top bar's menu button opens the sidebar as a sheet, from the keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 900 });
  await page.goto("/");
  await expect(page).toHaveURL(teamUrl);
  const sidebar = page.getByRole("complementary", { name: "Sidebar" });
  const topBar = page.getByRole("banner", { name: "Top bar" });
  const menu = topBar.getByRole("button", { name: "Open navigation" });
  await expect(sidebar).toBeHidden();
  await expect(menu).toBeEnabled();

  // It is the control before the search field, so Tab reaches it.
  await topBar.getByRole("button", { name: /Search or jump to/ }).focus();
  await page.keyboard.press("Shift+Tab");
  await expect(menu).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(sidebar).toBeVisible();
  await expect(menu).toHaveAttribute("aria-expanded", "true");
  await expect(sidebar.getByRole("button", { name: `Team ${firstTeam}` })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(sidebar).toBeHidden();
  await expect(menu).toBeFocused();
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
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  await expect(page.getByRole("link", { name: "General" })).toHaveAttribute("aria-current", "page");
});
