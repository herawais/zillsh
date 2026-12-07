import { expect, test, type Page } from "@playwright/test";
import { addServer, trustAndBootstrap } from "./helpers";
import { teamUrl } from "./test-user";

// Runs in the "monitor" project, after "chromium": the test server's "web-1", which
// e2e/servers.spec.ts bootstraps there, has been collecting readings since.

/** A team of its own, so its notifications and settings touch no other spec. */
async function newTeam(page: Page, name: string) {
  await page.goto("/teams/new");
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

// ponytail: T-039 asks for a failed build. Until T-021's deploy jobs are on main no
// build can fail, so a failed bootstrap, which T-038 notifies alike, stands in.
test("a failed run shows a notification in the bell; marking it read clears the count", async ({
  page,
}) => {
  test.setTimeout(4 * 60_000);
  await newTeam(page, "Watch");
  const teamPath = new URL(page.url()).pathname;
  const bell = (name: string | RegExp) => page.getByRole("button", { name });
  await expect(bell("Notifications")).toBeVisible();

  // Its key is never installed, so the bootstrap fails at once, before it installs anything.
  await addServer(page, "never-ready", teamPath);
  await trustAndBootstrap(page, "never-ready");
  await expect(page.getByText("Unreachable", { exact: true }).filter({ visible: true })).toBeVisible({
    timeout: 2 * 60_000,
  });

  await expect(bell("Notifications, 1 unread")).toBeVisible({ timeout: 60_000 }); // asks every 30 s
  await bell("Notifications, 1 unread").click();
  const dialog = page.getByRole("dialog", { name: "Notifications" });
  await expect(dialog.getByText("Bootstrap of server never-ready failed")).toBeVisible();
  await dialog.getByRole("button", { name: "Mark read" }).click();
  await expect(bell("Notifications")).toBeVisible();
  await expect(bell(/unread/)).toHaveCount(0);
});

test("saving a webhook URL shows its secret once", async ({ page }) => {
  await newTeam(page, "Webhooks");
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("textbox", { name: "Webhook URL" }).fill("https://hooks.example.com/zill");
  await page.getByRole("button", { name: "Save webhook" }).click();

  const secret = page.getByRole("textbox", { name: "Webhook secret" });
  await expect(secret).toHaveValue(/\S{16,}/);

  // Afterwards the URL is shown, the secret never again.
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Webhook URL" })).toHaveValue("https://hooks.example.com/zill");
  await expect(page.getByRole("textbox", { name: "Webhook secret" })).toHaveCount(0);
});
