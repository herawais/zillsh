import { expect, test, type Page } from "@playwright/test";
import { addServer, attachRepository, createInstance, instanceStatus, instanceTab, newMember, onTestServer, trustAndBootstrap } from "./helpers";
import { teamUrl, teamPathOf } from "./test-user";

// Runs in the "monitor" project, after "instances": it bootstraps the test server too,
// so it runs alone. The test server's "web-1", which e2e/servers.spec.ts bootstrapped,
// has been collecting readings since.

/** A team of its own, so its notifications and settings touch no other spec. */
async function newTeam(page: Page, name: string) {
  await page.goto("/teams/new");
  // Type once the form is hydrated, or it takes the name for its starting value and
  // keeps Create team disabled. The sidebar's switcher is enabled once it is.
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

test("a failed update shows a notification in the bell; marking it read clears the count", async ({
  page,
}) => {
  // A bootstrap (up to ten minutes), a new instance (4 to 6 minutes: the test server has
  // Odoo 17.0 since e2e/instances.spec.ts) and a failed update.
  test.setTimeout(30 * 60_000);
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

  await test.step("an update fails: its repository's deploy key was never authorized", async () => {
    await createInstance(page, { name: "watch", server: "watch-server" });
    await instanceStatus(page, "Running", 20);
    await instanceTab(page, "Repositories").click();
    const access = await attachRepository(page, { url: "git@testserver:/srv/git/sample_addons.git" });
    await access.getByRole("button", { name: "Deploy it" }).click();
    await expect(
      page.getByRole("region", { name: "Update", exact: true }).getByText("Failed", { exact: true }),
    ).toBeVisible({ timeout: 3 * 60_000 });
  });

  await expect(bell("Notifications, 1 unread")).toBeVisible({ timeout: 60_000 }); // asks every 30 s
  await bell("Notifications, 1 unread").click();
  const dialog = page.getByRole("dialog", { name: "Notifications" });
  await expect(dialog.getByText("Update of watch failed")).toBeVisible();
  await dialog.getByRole("button", { name: "Mark read" }).click();
  await expect(bell("Notifications")).toBeVisible();
  await expect(bell(/unread/)).toHaveCount(0);
});

test("owners add, edit, test and delete destinations; admins see them read-only", async ({ page, browser }) => {
  test.setTimeout(3 * 60_000);
  await newTeam(page, "Webhooks");
  const teamId = teamPathOf(page.url()).split("/")[2];
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("link", { name: "Notifications" }).click();
  await expect(page.getByRole("heading", { name: "Destinations" })).toBeVisible();
  await expect(
    page.getByText("No destinations: notifications show in the bell only.").filter({ visible: true }),
  ).toBeVisible();
  const row = (name: string) => page.getByRole("row").filter({ hasText: name });

  await test.step("a Slack destination, which takes the problems by default", async () => {
    await page.getByRole("button", { name: "Add destination" }).click();
    const dialog = page.getByRole("dialog", { name: "Add destination" });
    await expect(dialog.getByRole("radio", { name: /^Slack/ })).toBeChecked();
    await expect(dialog.getByRole("checkbox", { name: "Update failed" })).toBeChecked();
    await expect(dialog.getByRole("checkbox", { name: "Server problems" })).toBeChecked();
    await expect(dialog.getByRole("checkbox", { name: "Update succeeded" })).not.toBeChecked();
    await expect(dialog.getByRole("switch", { name: "Production instances only" })).not.toBeChecked();
    await dialog.getByRole("textbox", { name: "Name" }).fill("#prod-alerts");
    await dialog.getByRole("textbox", { name: "URL" }).fill("https://hooks.slack.com/services/T000/B000/x9Qa");
    await dialog.getByRole("button", { name: "Add destination" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(row("#prod-alerts")).toContainText("https://hooks.slack.com/…/x9Qa");
    await expect(row("#prod-alerts")).toContainText("Slack");
    await expect(row("#prod-alerts")).toContainText("6 events");
    await expect(row("#prod-alerts")).toContainText("Nothing sent yet");
    await expect(page.getByRole("textbox", { name: "Webhook secret" })).toHaveCount(0);
  });

  await test.step("a Webhook, whose secret shows once", async () => {
    await page.getByRole("button", { name: "Add destination" }).click();
    const dialog = page.getByRole("dialog", { name: "Add destination" });
    await dialog.getByRole("radio", { name: /^Webhook/ }).click();
    await dialog.getByRole("textbox", { name: "Name" }).fill("receiver");
    // Nothing listens there, so the API's connection is refused; development allows any address.
    await dialog.getByRole("textbox", { name: "URL" }).fill("http://127.0.0.1:9/");
    await dialog.getByRole("button", { name: "Add destination" }).click();
    const shown = page.getByRole("dialog", { name: "Copy the secret of receiver" });
    await expect(shown.getByRole("textbox", { name: "Webhook secret" })).toHaveValue(/^[0-9a-f]{64}$/);
    await shown.getByRole("button", { name: "Done" }).click();
    await expect(shown).toHaveCount(0);
    await expect(row("receiver")).toContainText("Webhook");

    // Afterwards only the URL's hint shows, which leaves out a bare "/", and the secret never again.
    await page.reload();
    await expect(row("receiver")).toContainText("http://127.0.0.1:9");
    await expect(page.getByRole("textbox", { name: "Webhook secret" })).toHaveCount(0);
  });

  await test.step("Edit changes the events and the Production switch, and keeps the URL", async () => {
    await row("#prod-alerts").getByRole("button", { name: "Actions for #prod-alerts" }).click();
    await page.getByRole("menuitem", { name: "Edit…" }).click();
    const dialog = page.getByRole("dialog", { name: "Edit #prod-alerts" });
    const url = dialog.getByRole("textbox", { name: "URL" });
    await expect(url).toHaveValue("");
    await expect(url).toHaveAttribute("placeholder", "https://hooks.slack.com/…/x9Qa");
    await dialog.getByRole("checkbox", { name: "Update succeeded" }).click();
    await dialog.getByRole("checkbox", { name: "Server ready" }).click();
    await dialog.getByRole("switch", { name: "Production instances only" }).click();
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(row("#prod-alerts")).toContainText("8 events");
    await expect(row("#prod-alerts")).toContainText("Production only");
    await expect(row("#prod-alerts")).toContainText("https://hooks.slack.com/…/x9Qa");

    await page.getByRole("button", { name: "8 events of #prod-alerts" }).click();
    const events = page.getByRole("dialog", { name: "Events of #prod-alerts" });
    await expect(events).toContainText("Update succeeded");
    await expect(events).toContainText("Server ready");
    await page.keyboard.press("Escape");
    await expect(events).toHaveCount(0);
  });

  await test.step("Send test to an address that refuses shows the error in a toast and on the row", async () => {
    await row("receiver").getByRole("button", { name: "Send test to receiver" }).click();
    const toast = page.getByRole("region", { name: "Updates" }).getByRole("listitem");
    await expect(toast.filter({ hasText: "Test message to receiver failed: Could not connect" })).toBeVisible();
    await expect(row("receiver")).toContainText(/Failed (just now|1 min ago): Could not connect/);
  });

  await test.step("Delete asks first, naming the destination", async () => {
    await row("#prod-alerts").getByRole("button", { name: "Actions for #prod-alerts" }).click();
    await page.getByRole("menuitem", { name: "Delete…" }).click();
    const confirm = page.getByRole("alertdialog", { name: "Delete #prod-alerts?" });
    await confirm.getByRole("button", { name: "Delete destination" }).click();
    await expect(confirm).toHaveCount(0);
    await expect(row("#prod-alerts")).toHaveCount(0);
    await expect(row("receiver")).toBeVisible();
  });

  await test.step("an admin sees the list without its buttons", async () => {
    const context = await newMember(page, browser, teamId, { name: "Nia Notify", email: "nia@example.com" }, "admin");
    const other = await context.newPage();
    await other.goto(`/teams/${teamId}/settings/notifications`);
    const adminRow = other.getByRole("row").filter({ hasText: "receiver" });
    await expect(adminRow).toContainText("http://127.0.0.1:9");
    await expect(adminRow).toContainText("Webhook");
    await expect(adminRow).toContainText(/Failed .+: Could not connect/);
    await expect(other.getByText(/Only owners change them/)).toBeVisible();
    await expect(other.getByRole("button", { name: /^(Add destination|Send test|Actions for)/ })).toHaveCount(0);
    await context.close();
  });
});
