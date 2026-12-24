import { expect, test, type Page } from "@playwright/test";
import { admin } from "./test-user";

test("after setup, /setup leads to /login", async ({ page }) => {
  await page.goto("/setup");
  await expect(page).toHaveURL("/login");
});

// These start logged out. Logging out ends only the session these tests create
// themselves, never the saved one every other spec shares.
test.describe("without a session", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("/ answers with a redirect to /login", async ({ request }) => {
    const response = await request.get("/", { maxRedirects: 0 });
    expect(response.status()).toBe(307);
    expect(response.headers().location).toBe("/login?next=%2F");
  });

  test("no page may be shown inside another site's frame", async ({ request }) => {
    for (const path of ["/login", "/", "/api/health"]) {
      const headers = (await request.get(path, { maxRedirects: 0 })).headers();
      expect(headers["content-security-policy"], path).toContain("frame-ancestors 'none'");
      expect(headers["x-frame-options"], path).toBe("DENY");
    }
  });

  test("a session cookie the API does not know leads to /login", async ({ page, baseURL }) => {
    await page.context().addCookies([{ name: "zill_session", value: "unknown", url: baseURL }]);
    await page.goto("/");
    await expect(page).toHaveURL("/login");
  });

  test("a wrong password shows an error and stays on /login", async ({ page }) => {
    await page.goto("/login");
    await logIn(page, "not-the-password");

    await expect(page.getByText("Wrong email or password")).toBeVisible();
    await expect(page).toHaveURL("/login");
  });

  test("logging in returns to the page asked for; logging out leads to /login", async ({ page }) => {
    await page.goto("/teams/new?from=test");
    await expect(page).toHaveURL("/login?next=%2Fteams%2Fnew%3Ffrom%3Dtest");
    await logIn(page, admin.password);
    await expect(page).toHaveURL("/teams/new?from=test");

    await page.getByRole("button", { name: admin.name }).click();
    await page.getByRole("menuitem", { name: "Log out" }).click();
    await expect(page).toHaveURL("/login");

    await page.goto("/");
    await expect(page).toHaveURL("/login?next=%2F");
  });
});

async function logIn(page: Page, password: string) {
  await page.getByRole("textbox", { name: "Email" }).fill(admin.email);
  await page.getByLabel("Password", { exact: true }).filter({ visible: true }).fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
}
