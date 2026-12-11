import { expect, test, type Page, type Request } from "@playwright/test";
import { addServer, newMember, testServerFingerprint } from "./helpers";
import { teamUrl, teamPathOf } from "./test-user";

// Runs in "chromium". Each test works in a team of its own, named after "Ops", so
// its events and notifications reach no other spec.

/** A team of its own; leaves the page on the new team. */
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

/** The top bar's word for the live connection. */
const live = (page: Page) => page.getByRole("banner", { name: "Top bar" }).getByRole("status");

/** The live layer's `router.refresh()` of the page at `path`: a flight request that isn't a prefetch. */
const refreshOf = (path: string) => (request: Request) => {
  const headers = request.headers();
  return (
    headers.rsc === "1" &&
    !headers["next-router-prefetch"] &&
    !headers["next-hmr-refresh"] &&
    new URL(request.url()).pathname === path
  );
};

test("the bell shows a failed bootstrap without a reload", async ({ page }) => {
  test.setTimeout(3 * 60_000); // four pages, each compiled on its first visit, and a bootstrap
  await newTeam(page, "Pulse");
  const teamPath = teamPathOf(page.url());
  await expect(live(page)).toHaveText("Live");
  await expect(page.getByRole("button", { name: "Notifications" })).toBeVisible();

  // Zillsh's key is never added to the test server: the bootstrap fails at its SSH login,
  // before it runs anything there.
  await addServer(page, "pulse-server", teamPath);
  await page.getByRole("button", { name: "Check connection" }).click();
  await expect(page.getByRole("textbox", { name: "Host key fingerprint" })).toHaveValue(testServerFingerprint());
  let loads = 0;
  page.on("load", () => (loads += 1));
  await page.getByRole("button", { name: "Trust and bootstrap" }).click();

  // The bell no longer polls: the stream's signal makes it load the new notification.
  const bell = page.getByRole("button", { name: "Notifications, 1 unread" });
  await expect(bell).toBeVisible({ timeout: 60_000 });
  expect(loads).toBe(0);
  await bell.click();
  await expect(
    page.getByRole("dialog", { name: "Notifications" }).getByText("Bootstrap of server pulse-server failed"),
  ).toBeVisible();
});

test("typing in an open dialog survives an incoming event", async ({ page, browser }) => {
  await newTeam(page, "Quill");
  const teamId = new URL(page.url()).pathname.split("/")[2];
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  await expect(live(page)).toHaveText("Live");
  const path = new URL(page.url()).pathname;

  await page.getByRole("button", { name: "Delete team…" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Delete Quill?" });
  const typed = dialog.getByRole("textbox", { name: "Type Quill to confirm" });
  await typed.click();
  await typed.pressSequentially("Qu");

  // Someone joins the team in another browser: "member.joined" arrives and the page refreshes.
  const refreshed = page.waitForRequest(refreshOf(path));
  const other = await newMember(page, browser, teamId, { name: "Quinn Quill", email: "quinn@example.com" }, "developer");
  await refreshed;
  await other.close();

  // The dialog, the text and the focus are still there.
  await expect(dialog).toBeVisible();
  await expect(typed).toHaveValue("Qu");
  await expect(typed).toBeFocused();
  await typed.pressSequentially("ill");
  await expect(dialog.getByRole("button", { name: "Delete team" })).toBeEnabled();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);

  // And the new member is in the team.
  await page.getByRole("link", { name: "Members" }).click();
  await expect(page.getByRole("cell", { name: "Quinn Quill", exact: true })).toBeVisible();
});

test("blocking the events route shows Reconnecting, unblocking returns to Live", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(teamUrl);
  await expect(live(page)).toHaveText("Live");

  let blocked = 0;
  await page.route("**/events*", (route) => {
    blocked += 1;
    return route.abort();
  });
  // A new team opens a stream of its own, which cannot get through.
  await newTeam(page, "Relay");
  await expect(live(page)).toHaveText("Reconnecting");
  await expect.poll(() => blocked).toBeGreaterThan(1); // it keeps trying
  await expect(live(page)).toHaveText("Reconnecting");

  // Through again: Live, and the page refreshes once to catch up on what it missed.
  const refreshed = page.waitForRequest(refreshOf(new URL(page.url()).pathname));
  await page.unroute("**/events*");
  await expect(live(page)).toHaveText("Live");
  await refreshed;
});

test("navigating between a team's pages keeps its one event stream open", async ({ page }) => {
  // Every request for an event stream, from the first page on.
  const streams: string[] = [];
  page.on("request", (request) => {
    if (/^\/api\/teams\/[^/]+\/events$/.test(new URL(request.url()).pathname)) streams.push(request.url());
  });
  await page.goto("/");
  await expect(page).toHaveURL(teamUrl);
  await expect(live(page)).toHaveText("Live");

  const sections = page.getByRole("navigation", { name: "Main" });
  for (const name of ["Instances", "Servers", "Activity"]) {
    await sections.getByRole("link", { name }).click();
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    await expect(live(page)).toHaveText("Live");
  }
  // Past the provider's grace for a remount: a stream let go would have reopened by now.
  await page.waitForTimeout(6000);
  await expect(live(page)).toHaveText("Live");
  // One stream for the whole visit: no navigation, and no double effect of React in dev, reopened it.
  expect(streams).toHaveLength(1);
});
