import { expect, test } from "@playwright/test";
import { sharedInstance } from "./helpers";
import { teamUrl } from "./test-user";

// ⌘K and the keyboard shortcuts (T-077), on what e2e/servers.spec.ts and
// e2e/instances.spec.ts leave in Ops: the server web-1, and shop, not yet
// production. Its own project, after "instances" (playwright.config.ts).

test("⌘K jumps to a server by name, G then I opens Instances, and an instance's action opens its dialog", async ({ page }) => {
  const shop = sharedInstance("shop");
  await page.goto("/");
  await expect(page).toHaveURL(teamUrl);
  await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
  const menu = page.getByRole("dialog", { name: "Command menu" });
  const input = menu.getByRole("combobox", { name: "Search or jump to…" });

  await test.step("the top bar's search field opens it; Esc closes it and focus goes back", async () => {
    const search = page.getByRole("banner", { name: "Top bar" }).getByRole("button", { name: /^Search or jump to…/ });
    await search.click();
    await expect(input).toBeFocused();
    // Its groups, in order: the Overview has no actions; Teams only if other teams exist by now.
    await expect(menu.getByRole("option", { name: /^web-1/ })).toBeVisible();
    const headings = await menu.locator("[cmdk-group-heading]").allTextContents();
    expect(headings).toEqual(["Go to", "Instances", "Servers", ...(headings.length > 3 ? ["Teams"] : [])]);
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(search).toBeFocused();
  });

  await test.step("⌘K, a server's name, Enter: its page", async () => {
    await page.keyboard.press("ControlOrMeta+k");
    await expect(input).toBeFocused();
    await input.fill("web-1");
    // The active result, as the combobox tells a screen reader.
    const server = menu.getByRole("option", { name: /^web-1/ });
    await expect(server).toHaveAttribute("aria-selected", "true");
    await expect(input).toHaveAttribute("aria-activedescendant", (await server.getAttribute("id"))!);
    await page.keyboard.press("Enter");
    await expect(menu).toBeHidden();
    await expect(page).toHaveURL(/\/teams\/[0-9a-f-]{36}\/servers\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { level: 1, name: "web-1" })).toBeVisible();
  });

  await test.step("G then I: Instances; C there: New instance; ? lists the shortcuts", async () => {
    await page.keyboard.press("g");
    await page.keyboard.press("i");
    await expect(page.getByRole("heading", { level: 1, name: "Instances" })).toBeVisible();
    await expect(page).toHaveURL(/\/instances$/);
    await page.keyboard.press("c");
    await expect(page.getByRole("heading", { level: 1, name: "New instance" })).toBeVisible();
    await expect(page).toHaveURL(/\/instances\/new$/);
    await page.keyboard.press("?");
    const shortcuts = page.getByRole("dialog", { name: "Keyboard shortcuts" });
    await expect(shortcuts.getByText("Go to Instances")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(shortcuts).toBeHidden();
  });

  await test.step("an instance by name, then its Copy database from…, which opens its dialog; Cancel", async () => {
    await page.keyboard.press("ControlOrMeta+k");
    await input.fill(shop.name);
    await expect(menu.getByRole("option", { name: new RegExp(`^${shop.name}`) })).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`${shop.path}$`));
    await expect(page.getByRole("heading", { level: 1, name: shop.name })).toBeVisible();

    await page.keyboard.press("ControlOrMeta+k");
    // The instance's actions come first, as its page bar and "⋯" menu offer them; the server's
    // page, which Next.js keeps hidden, offers nothing now.
    await expect(menu.locator("[cmdk-group-heading]").first()).toHaveText("Actions");
    await expect(menu.getByRole("option", { name: "Update now" })).toBeVisible();
    await expect(menu.getByRole("option", { name: /Bootstrap again|Delete server/ })).toHaveCount(0);
    await input.fill("copy");
    const copy = menu.getByRole("option", { name: "Copy database from…" });
    await expect(copy).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: `Copy a database into ${shop.name}` });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`${shop.path}$`));
  });
});
