import { expect, test, type Page } from "@playwright/test";
import { firstTeam } from "./test-user";

// The team's Overview as a dashboard (T-071), on what the projects before it leave:
// in Ops, web-1 and build-server reading every minute, and shop, production, with its
// updates and backups; in Watch (e2e/monitoring.spec.ts), watch, whose last update failed.
// e2e/layout.spec.ts checks its layout.

/** Opens a team's Overview from the teams list, once its numbers have loaded. */
async function openOverview(page: Page, team: string) {
  await page.goto("/teams");
  await page.getByRole("link", { name: team, exact: true }).click();
  // The sidebar names the team; the page bar's crumb is the page's title.
  await expect(page.getByRole("button", { name: `Team ${team}` })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
  await expect(page.locator('main [aria-busy="true"]:visible')).toHaveCount(0);
}

test("Ops: the stat strip, both charts, recent activity and shop's card, with its memory", async ({ page }) => {
  await openOverview(page, firstTeam);

  const glance = page.getByRole("region", { name: "At a glance" });
  const tiles = glance.locator("[data-stat]");
  await expect(tiles).toHaveCount(5);
  await expect(tiles.locator("[data-stat-label]")).toHaveText(["Instances", "Servers", "Backups", "Alerts", "Updates"]);
  await expect(glance.getByRole("link", { name: /^Instances \d+ of \d+ running/ })).toHaveAttribute("href", /\/instances$/);
  await expect(glance.getByRole("link", { name: /^Servers \d+ of \d+ ready/ })).toHaveAttribute("href", /\/servers$/);
  // shop was backed up by e2e/backups.spec.ts, within 26 hours.
  await expect(tiles.nth(2)).toContainText(/of \d+ production/);
  expect(Number(await tiles.nth(2).locator("[data-stat-value]").textContent())).toBeGreaterThan(0);
  expect(Number(await tiles.nth(4).locator("[data-stat-value]").textContent())).toBeGreaterThan(0);

  const servers = page.getByRole("region", { name: "Servers, last 24 hours" });
  await expect(servers.getByRole("list", { name: "Legend" })).toContainText("web-1");
  await expect(servers.getByRole("list", { name: "Legend" })).toContainText("build-server");
  await expect(servers.getByRole("figure", { name: "CPU" }).locator(".recharts-line-curve").first()).toBeVisible();
  await expect(servers.getByRole("figure", { name: "Memory" }).locator(".recharts-line-curve").first()).toBeVisible();

  const updates = page.getByRole("region", { name: "Updates, last 14 days" });
  await expect(updates.getByRole("list", { name: "Legend" })).toHaveText(/Succeeded\s*Failed/);
  await expect(updates.locator(".recharts-bar-rectangle path").first()).toBeVisible();
  await updates.getByRole("button", { name: "Show as a table" }).click();
  const today = updates.getByRole("row").nth(1);
  const succeeded = Number(await today.getByRole("cell").first().textContent());
  expect(succeeded, "updates of today that succeeded").toBeGreaterThan(0);

  await expect(page.getByRole("region", { name: "Needs attention" })).toBeVisible();
  const activity = page.getByRole("region", { name: "Recent activity" });
  await expect(activity.getByRole("listitem")).toHaveCount(10);
  await expect(activity.getByRole("link", { name: "View all activity" })).toHaveAttribute("href", /\/activity$/);

  const production = page.getByRole("region", { name: "Production instances" });
  const shop = production.getByRole("article", { name: "shop" });
  await expect(shop).toBeVisible();
  await expect(shop).toContainText("Production");
  // The memory gap: a running instance with readings shows its RAM, not "–".
  await expect(shop.getByRole("meter", { name: "RAM" })).toHaveAttribute("aria-valuetext", /^\d+(\.\d)? %, \S+ [KMG]B of \S+ [KMG]B$/);
});

test("Watch: the failed update needs attention, and no production instance says where to start", async ({ page }) => {
  await openOverview(page, "Watch");

  const attention = page.getByRole("region", { name: "Needs attention" });
  const item = attention.getByRole("listitem").filter({ hasText: "Update of watch failed" });
  await expect(item).toContainText("Update failed");
  await expect(item.getByRole("link", { name: "Update of watch failed" })).toHaveAttribute(
    "href",
    /\/instances\/[a-z0-9]{8}\/updates\/[0-9a-f-]{36}$/,
  );
  await expect(page.getByRole("region", { name: "At a glance" }).locator("[data-bad]")).toContainText(["1 failed"]);

  const production = page.getByRole("region", { name: "Production instances" });
  await expect(production).toContainText("No production instances yet.");
  await expect(production.getByRole("link", { name: "New instance" })).toHaveAttribute("href", /\/instances\/new$/);
});
