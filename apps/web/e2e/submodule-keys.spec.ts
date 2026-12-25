import { expect, test, type Page } from "@playwright/test";
import { instanceTab, sharedInstance } from "./helpers";

// Runs in the "submodule-keys" project, after "instances", on shop and its repository
// (T-147, decision 0018). It deploys nothing and leaves the team without a key, as it was.
// With ZILL_E2E_SCREENSHOTS set, it photographs what it passes, at 1440 and 390, light and dark.

const screenshots = process.env.ZILL_E2E_SCREENSHOTS;

async function shoot(page: Page, shot: string) {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    // Nothing is wider than the page, and a dialog fits it, once the page has followed the resize.
    await expect(async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const dialog = page.locator("[role=dialog]:visible, [role=alertdialog]:visible").last();
      if ((await dialog.count()) === 0) return;
      const box = (await dialog.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(844);
    }).toPass({ timeout: 5000 });
    if (!screenshots) continue;
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expect(page.locator("html")).toHaveClass(new RegExp(`\\b${scheme}\\b`));
      await page.waitForTimeout(250); // colors change with a 150ms transition
      await page.screenshot({ path: `test-results/${screenshots}/${shot}-${width}-${scheme}.png`, animations: "disabled" });
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1280, height: 720 });
}

test("a submodule key is added, chosen on a repository, and deleted", async ({ page }) => {
  test.setTimeout(3 * 60_000);
  const shop = sharedInstance("shop");
  const settings = `/teams/${shop.path.split("/")[2]}/settings`;

  const addKey = async (url: string, name: string) => {
    await page.getByRole("button", { name: "Add submodule key" }).click();
    const form = page.getByRole("dialog", { name: "Add a submodule key" });
    await form.getByRole("textbox", { name: "Submodule URL" }).fill(url);
    await form.getByRole("button", { name: "Add key" }).click();
    const access = page.getByRole("dialog", { name: `Give Zillsh access to ${name}` });
    await expect(access.getByRole("textbox", { name: "Public key" })).toHaveValue(/^ssh-ed25519 \S+/);
    await expect(access).toContainText("Settings → Deploy keys");
    return access;
  };

  await test.step("without a key, a repository offers no choice", async () => {
    await page.goto(shop.path);
    await instanceTab(page, "Repositories").click();
    await page.getByRole("button", { name: "Attach repository" }).click();
    const dialog = page.getByRole("dialog", { name: "Attach a repository" });
    await expect(dialog.getByRole("button", { name: "Attach", exact: true })).toBeEnabled();
    await expect(dialog.getByRole("group", { name: "Submodule keys" })).toHaveCount(0);
  });

  await test.step("Settings → Submodule keys adds one by its URL and shows its public key", async () => {
    await page.goto(`${settings}/general`);
    await page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name: "Submodule keys" }).click();
    await expect(page).toHaveURL(/\/settings\/submodule-keys$/);
    await expect(page.getByText("No submodule key yet.").filter({ visible: true })).toBeVisible();
    await shoot(page, "settings-empty");
    const access = await addKey("git@github.com:acme/shared.git", "acme/shared");
    await shoot(page, "public-key");
    await access.getByRole("button", { name: "Close" }).click();
    await expect(page.getByRole("row").filter({ hasText: "acme/shared" })).toContainText("No instance");
  });

  await test.step("the same repository written another way is refused", async () => {
    await page.getByRole("button", { name: "Add submodule key" }).click();
    const form = page.getByRole("dialog", { name: "Add a submodule key" });
    await form.getByRole("textbox", { name: "Submodule URL" }).fill("ssh://git@github.com/acme/shared");
    await form.getByRole("button", { name: "Add key" }).click();
    await expect(form).toContainText("The team already has a key for acme/shared");
    await shoot(page, "add-refused");
    await form.getByRole("button", { name: "Cancel" }).click();
  });

  await test.step("attaching a repository offers it, not chosen, and adds another from there", async () => {
    await page.goto(shop.path);
    await instanceTab(page, "Repositories").click();
    await page.getByRole("button", { name: "Attach repository" }).click();
    const dialog = page.getByRole("dialog", { name: "Attach a repository" });
    await expect(dialog.getByRole("checkbox", { name: "acme/shared" })).not.toBeChecked();
    await dialog.getByRole("textbox", { name: "URL" }).fill("git@github.com:acme/addons.git");
    const access = await addKey("git@github.com:acme/reports.git", "acme/reports");
    await access.getByRole("button", { name: "Close" }).click();
    await expect(dialog.getByRole("checkbox", { name: "acme/reports" })).toBeChecked();
    await expect(dialog.getByRole("textbox", { name: "URL" })).toHaveValue("git@github.com:acme/addons.git");
    await shoot(page, "attach");
    await dialog.getByRole("button", { name: "Cancel" }).click();
  });

  await test.step("the attached repository chooses it, and nothing is deployed", async () => {
    const edit = async () => {
      await page.getByRole("button", { name: /^Actions for / }).first().click();
      await page.getByRole("menuitem", { name: "Edit…" }).click();
      return page.getByRole("dialog", { name: /^Edit / });
    };
    let dialog = await edit();
    await dialog.getByRole("checkbox", { name: "acme/shared" }).click();
    await shoot(page, "edit");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText("The next update uses the submodule keys chosen.")).toBeVisible();
    await page.reload();
    dialog = await edit();
    await expect(dialog.getByRole("checkbox", { name: "acme/shared" })).toBeChecked();
    await expect(dialog.getByRole("checkbox", { name: "acme/reports" })).not.toBeChecked();
    await dialog.getByRole("button", { name: "Cancel" }).click();
  });

  await test.step("deleting asks first, and names the instance that uses it", async () => {
    await page.goto(`${settings}/submodule-keys`);
    const used = page.getByRole("row").filter({ hasText: "acme/shared" });
    await expect(used.getByRole("link", { name: "shop", exact: true })).toBeVisible();
    await shoot(page, "settings");
    for (const [name, words] of [
      ["acme/shared", "Repositories of shop use it."],
      ["acme/reports", "No repository uses it."],
    ]) {
      await page.getByRole("button", { name: `Actions for ${name}` }).click();
      await page.getByRole("menuitem", { name: "Delete…" }).click();
      const confirm = page.getByRole("alertdialog", { name: `Delete the key for ${name}?` });
      await expect(confirm).toContainText(words);
      if (name === "acme/shared") await shoot(page, "delete-in-use");
      await confirm.getByRole("button", { name: "Delete key" }).click();
      await expect(confirm).toBeHidden();
      await expect(page.getByRole("row").filter({ hasText: name })).toHaveCount(0);
    }
    await expect(page.getByText("No submodule key yet.").filter({ visible: true })).toBeVisible();
  });
});
