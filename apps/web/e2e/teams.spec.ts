import { expect, test, type Page } from "@playwright/test";
import { admin, firstTeam, teamUrl } from "./test-user";

const developer = {
  name: "Dan Developer",
  email: "dan@example.com",
  password: "a-developer-password",
};

const row = (page: Page, name: string) => page.getByRole("row").filter({ hasText: name });

/** Opens the team's Members tab, under the sidebar's Settings. */
async function openMembers(page: Page) {
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Settings" }).click();
  await page.getByRole("link", { name: "Members" }).click();
  await expect(page.getByRole("link", { name: "Members" })).toHaveAttribute("aria-current", "page");
}

test("an invited developer joins, sees no controls and becomes an admin", async ({
  page,
  browser,
  baseURL,
}) => {
  test.slow(); // in next dev, every page compiles on its first visit

  await test.step("the owner creates a developer invite", async () => {
    await page.goto("/");
    await expect(page).toHaveURL(teamUrl);
    await openMembers(page);
    await expect(page.getByRole("heading", { name: "Invites" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Role", exact: true })).toHaveValue("developer");
    await page.getByRole("button", { name: "Create invite link" }).click();
    await expect(page.getByText("Invite link for a developer")).toBeVisible();
    // The pending invite is listed, with Revoke in its row's "⋯".
    await page.getByRole("button", { name: /^Actions for the developer invite/ }).click();
    await expect(page.getByRole("menuitem", { name: "Revoke invite" })).toBeVisible();
    await page.keyboard.press("Escape");
  });
  const link = await page.getByRole("textbox", { name: "Invite link" }).inputValue();
  const teamPath = new URL(page.url()).pathname.replace(/\/settings\/members$/, "");

  // A second browser, with nobody logged in. Without the empty storageState it
  // would inherit the project's, and be logged in as the owner.
  const other = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const devPage = await other.newPage();

  await test.step("a new person opens the link, creates an account and lands in the team", async () => {
    await devPage.goto(link);
    await expect(devPage.getByRole("heading", { name: `Join ${firstTeam}` })).toBeVisible();
    await expect(devPage.getByText("You are invited as a developer.")).toBeVisible();
    await devPage.getByRole("textbox", { name: "Name", exact: true }).fill(developer.name);
    await devPage.getByRole("textbox", { name: "Email" }).fill(developer.email);
    await devPage.getByLabel("Password", { exact: true }).fill(developer.password);
    await devPage.getByLabel("Confirm password").fill(developer.password);
    await devPage.getByRole("button", { name: "Create account and join" }).click();

    await expect(devPage).toHaveURL(teamPath);
    // A team opens on its Overview; a developer gets no "New instance".
    await expect(devPage.getByRole("heading", { name: "Overview", level: 1 })).toBeVisible();
    await expect(devPage.getByRole("button", { name: `Team ${firstTeam}` })).toBeVisible();
    await expect(devPage.getByRole("link", { name: "New instance" })).toHaveCount(0);
  });

  await test.step("the developer sees no invite or role controls", async () => {
    await openMembers(devPage);
    await expect(row(devPage, developer.name)).toContainText("developer");
    // Leaving is the developer's only action: their own row's "⋯".
    await devPage.getByRole("button", { name: `Actions for ${developer.name}` }).click();
    await expect(devPage.getByRole("menuitem")).toHaveText(["Leave team…"]);
    await devPage.keyboard.press("Escape");
    await expect(devPage.getByRole("button", { name: /^Actions for / })).toHaveCount(1);
    await expect(devPage.getByRole("combobox")).toHaveCount(0);
    await expect(devPage.getByRole("button", { name: /Remove|Revoke|Create invite/ })).toHaveCount(0);
    await expect(devPage.getByRole("heading", { name: "Invites" })).toHaveCount(0);
  });

  await test.step("the owner makes the developer an admin, and both see it", async () => {
    await page.reload();
    const role = page.getByRole("combobox", { name: `Role of ${developer.name}` });
    await expect(role).toHaveValue("developer");
    await Promise.all([
      page.waitForResponse((r) => r.request().method() === "PATCH" && r.ok()),
      role.selectOption("admin"),
    ]);
    await page.reload();
    await expect(page.getByRole("combobox", { name: `Role of ${developer.name}` })).toHaveValue("admin");

    await devPage.reload();
    await expect(row(devPage, developer.name)).toContainText("admin");
    await expect(devPage.getByRole("button", { name: "Create invite link" })).toBeVisible();
  });

  await test.step("the only owner trying to leave sees the API's refusal", async () => {
    await page.getByRole("button", { name: `Actions for ${admin.name}` }).click();
    await page.getByRole("menuitem", { name: "Leave team…" }).click();
    const dialog = page.getByRole("alertdialog", { name: `Leave ${firstTeam}?` });
    await dialog.getByRole("button", { name: "Leave team" }).click();
    await expect(dialog.getByText("A team needs at least one owner")).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(page).toHaveURL(/\/settings\/members$/);
  });

  await test.step("a team the developer does not belong to is not found", async () => {
    await page.getByRole("button", { name: `Team ${firstTeam}` }).click();
    await page.getByRole("menuitem", { name: "New team" }).click();
    await page.getByRole("textbox", { name: "Team name" }).fill("Staging");
    await page.getByRole("button", { name: "Create team" }).click();
    await expect(page).toHaveURL(teamUrl);
    await expect(page.getByRole("button", { name: "Team Staging" })).toBeVisible();

    await devPage.goto(new URL(page.url()).pathname);
    await expect(devPage.getByRole("heading", { name: "Page not found" })).toBeVisible();
  });
  await other.close();

  await test.step("someone with an account logs in from an invite link, then joins", async () => {
    const stagingPath = new URL(page.url()).pathname;
    await openMembers(page);
    await page.getByRole("button", { name: "Create invite link" }).click();
    const stagingLink = await page.getByRole("textbox", { name: "Invite link" }).inputValue();

    const visitor = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const visitorPage = await visitor.newPage();
    await visitorPage.goto(stagingLink);
    await visitorPage.getByRole("link", { name: "Log in" }).click();
    // Wait for the login page: until then the invite form's own fields are still showing.
    await expect(visitorPage.getByRole("heading", { name: "Log in to Zillsh" })).toBeVisible();
    await visitorPage.getByRole("textbox", { name: "Email" }).fill(developer.email);
    // Password fields have no role; skip the invite form's, hidden after navigating away.
    await visitorPage
      .getByLabel("Password", { exact: true })
      .filter({ visible: true })
      .fill(developer.password);
    await visitorPage.getByRole("button", { name: "Log in" }).click();

    await expect(visitorPage.getByText(`You are logged in as ${developer.name}.`)).toBeVisible();
    await visitorPage.getByRole("button", { name: "Join" }).click();
    await expect(visitorPage).toHaveURL(stagingPath);
    await visitor.close();
  });
});

test("an owner renames a team, and deletes it after typing its name", async ({ page }) => {
  await page.goto("/teams/new");
  // Type once the form is hydrated, or it takes the name for its starting value and
  // keeps Create team disabled. The sidebar's switcher is enabled once it is.
  await expect(page.getByRole("button", { name: "Choose a team" })).toBeEnabled();
  await page.getByRole("textbox", { name: "Team name" }).fill("Temp");
  await page.getByRole("button", { name: "Create team" }).click();
  await expect(page).toHaveURL(teamUrl);
  const tempUrl = page.url();

  // The home page opens the team used last, now this one. The switcher remembers it
  // once hydrated, when its button is enabled.
  await expect(page.getByRole("button", { name: "Team Temp" })).toBeEnabled();
  await page.goto("/");
  await expect(page).toHaveURL(tempUrl);

  await page.getByRole("link", { name: "Settings" }).click();
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeDisabled(); // nothing changed yet
  await page.getByRole("textbox", { name: "Team name" }).fill("Scratch");
  await save.click();
  await expect(page.getByRole("button", { name: "Team Scratch" })).toBeVisible();

  // Deleting is in the danger zone, behind a dialog that asks for the name.
  await page.getByRole("button", { name: "Delete team…" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Delete Scratch?" });
  const deleteButton = dialog.getByRole("button", { name: "Delete team", exact: true });
  await expect(deleteButton).toBeDisabled();
  await dialog.getByRole("textbox", { name: "Type Scratch to confirm" }).fill("Scratch");
  await deleteButton.click();

  // Back on the home page, which opens the first team's Overview: the one used last is gone.
  await expect(page).toHaveURL(teamUrl);
  await expect(page.getByRole("button", { name: `Team ${firstTeam}` })).toBeVisible();
});
