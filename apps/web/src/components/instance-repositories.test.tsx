import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { components } from "@/lib/api/schema";
import { duplicateWords, InstanceRepositories } from "./instance-repositories";

type Repository = components["schemas"]["RepositoryDto"];

const { put, del, patch, refresh } = vi.hoisted(() => ({
  put: vi.fn(),
  del: vi.fn(),
  patch: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("@/lib/api/client", () => ({ api: { PUT: put, DELETE: del, PATCH: patch, POST: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const now = Date.parse("2026-12-10T12:00:00Z");
const repository = (id: string, name: string, fields: Partial<Repository> = {}): Repository => ({
  id,
  instanceId: "k3x9m2pa",
  position: 0,
  kind: "addons",
  url: `git@github.com:${name}.git`,
  name,
  branch: "main",
  deployKey: `ssh-ed25519 AAAA ${id}`,
  webhookUrl: `http://localhost:3000/api/webhooks/repositories/${id}`,
  webhookSecret: "whsec",
  updateOnPush: true,
  deployedCommit: "9f2c1e0aa1b2",
  deployedMessage: "Fix the invoice report",
  deployedAt: "2026-12-10T10:00:00Z",
  target: null,
  requirements: null,
  createdAt: "2026-12-10T09:00:00Z",
  ...fields,
});

const rows = [
  repository("r1", "acme/addons"),
  repository("r2", "acme/theme", { deployedCommit: null, deployedMessage: null, deployedAt: null, updateOnPush: false }),
  repository("r3", "odoo/enterprise", { kind: "enterprise", branch: "17.0", position: null, updateOnPush: false }),
];
const shop = { id: "k3x9m2pa", name: "shop", production: false, odooVersion: "17.0" };

function renderTab(canManage: boolean, duplicates: components["schemas"]["DuplicateDto"][] = []) {
  render(
    <InstanceRepositories teamId="t1" instance={shop} repositories={rows} duplicates={duplicates} canManage={canManage} now={now} />,
  );
}

const table = () => screen.getByRole("table", { name: "Repositories" });
// Read from the DOM: an open confirm hides the list from the accessibility tree.
const names = () =>
  Array.from(document.querySelectorAll('table[aria-label="Repositories"] tbody tr'))
    .map((row) => row.textContent?.match(/acme\/addons|acme\/theme|odoo\/enterprise/)?.[0]);

test("the list: handle, repository and URL, kind, branch, deployed commit and Update on push", () => {
  renderTab(true);
  const headers = within(table()).getAllByRole("columnheader").map((header) => header.textContent);
  expect(headers).toEqual(["Order", "Repository", "Kind", "Branch", "Deployed", "Update on push", "Actions"]);
  const [first, second, third] = within(table()).getAllByRole("row").slice(1);
  expect(within(first).getByRole("button", { name: "Move acme/addons" })).toBeDefined();
  expect(first.textContent).toContain("git@github.com:acme/addons.git");
  expect(first.textContent).toContain("Addons");
  expect(first.textContent).toContain("9f2c1e0 Fix the invoice report");
  expect(first.textContent).toContain("2 h ago");
  expect(first.textContent).toContain("On");
  // One line: nothing stacks under the name or the commit.
  expect(first.querySelector(".flex-col")).toBeNull();
  expect(second.textContent).toContain("Not deployed yet");
  expect(second.textContent).toContain("Off");
  // Enterprise stays last, without a handle.
  expect(third.textContent).toContain("Enterprise");
  expect(within(third).queryByRole("button", { name: /^Move/ })).toBeNull();
  expect(screen.getByRole("button", { name: "Attach repository" })).toBeDefined();
});

test("developers see the list without handles, menus or Attach", () => {
  renderTab(false);
  expect(screen.queryByRole("button", { name: /^Move/ })).toBeNull();
  expect(screen.queryByRole("button", { name: /^Actions for/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "Attach repository" })).toBeNull();
  expect(names()).toEqual(["acme/addons", "acme/theme", "odoo/enterprise"]);
});

test("a warning above the list names the modules found twice and the repository that wins", () => {
  renderTab(true, [{ module: "sale_custom", repositories: ["acme/addons", "acme/theme"] }]);
  const warning = screen.getByText("Modules in more than one repository").closest("[data-slot=alert]")!;
  expect(warning.textContent).toContain("sale_custom: acme/addons's copy loads, not acme/theme's");
  expect(warning.compareDocumentPosition(table()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(duplicateWords([{ module: "web_x", repositories: ["a", "b", "c"] }])).toEqual([
    "web_x: a's copy loads, not b or c's",
  ]);
});

test("a dropped row asks first, saying Odoo restarts, then saves the order", async () => {
  put.mockResolvedValue({
    data: { repositories: [rows[1], rows[0], rows[2]], update: { id: "u5" } },
    response: { ok: true, status: 200 },
  });
  renderTab(true);
  const handle = screen.getByRole("button", { name: "Move acme/theme" });
  await act(async () => fireEvent.keyDown(handle, { key: " " }));
  await act(async () => fireEvent.keyDown(handle, { key: "ArrowUp" }));
  await act(async () => fireEvent.keyDown(handle, { key: " " }));

  const confirm = screen.getByRole("alertdialog", { name: "Save the new order?" });
  expect(confirm.textContent).toContain("restarts Odoo");
  expect(names()).toEqual(["acme/theme", "acme/addons", "odoo/enterprise"]);
  await act(async () => fireEvent.click(within(confirm).getByRole("button", { name: "Save order and update" })));
  expect(put).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}/repositories/order", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa" } },
    body: { ids: ["r2", "r1"] },
  });
  expect(names()).toEqual(["acme/theme", "acme/addons", "odoo/enterprise"]);
  const status = screen.getByRole("status");
  expect(status.textContent).toContain("The new order is saved, and an update applies it.");
  expect(within(status).getByRole("link", { name: "View the update" }).getAttribute("href")).toBe(
    "/teams/t1/instances/k3x9m2pa/updates/u5",
  );
});

test("cancelling the confirm puts the rows back", async () => {
  renderTab(true);
  const handle = screen.getByRole("button", { name: "Move acme/theme" });
  await act(async () => fireEvent.keyDown(handle, { key: " " }));
  await act(async () => fireEvent.keyDown(handle, { key: "ArrowUp" }));
  await act(async () => fireEvent.keyDown(handle, { key: " " }));
  await act(async () =>
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancel" })),
  );
  expect(put).not.toHaveBeenCalled();
  expect(names()).toEqual(["acme/addons", "acme/theme", "odoo/enterprise"]);
});

async function openRowMenu(name: string) {
  await act(async () => fireEvent.click(screen.getByRole("button", { name: `Actions for ${name}` })));
  return Array.from(screen.getByRole("menu").querySelectorAll('[role="menuitem"], [role="separator"]')).map(
    (node) => (node.getAttribute("role") === "separator" ? "---" : node.textContent),
  );
}

test("a row's menu: Edit, Show deploy key and webhook, then Detach in red", async () => {
  renderTab(true);
  expect(await openRowMenu("acme/addons")).toEqual(["Edit…", "Show deploy key and webhook", "---", "Detach…"]);
  expect(screen.getByRole("menuitem", { name: "Detach…" }).hasAttribute("data-destructive")).toBe(true);

  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Show deploy key and webhook" })));
  const shown = screen.getByRole("dialog", { name: "Deploy key and webhook of acme/addons" });
  expect(within(shown).getByRole("textbox", { name: "Deploy key" })).toHaveProperty("value", "ssh-ed25519 AAAA r1");
  expect(within(shown).getByRole("textbox", { name: "Webhook secret" })).toHaveProperty("value", "whsec");
});

test("Edit saves the branch and Update on push; a new branch queues an update", async () => {
  patch.mockResolvedValue({ data: { repository: rows[0], update: { id: "u6" } }, response: { ok: true, status: 200 } });
  renderTab(true);
  await openRowMenu("acme/addons");
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Edit…" })));
  const dialog = screen.getByRole("dialog", { name: "Edit acme/addons" });
  fireEvent.change(within(dialog).getByRole("textbox", { name: "Branch" }), { target: { value: "17.0" } });
  fireEvent.click(within(dialog).getByRole("switch", { name: "Update on push" }));
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Save and update" })));
  expect(patch).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}/repositories/{repositoryId}", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa", repositoryId: "r1" } },
    body: { branch: "17.0", updateOnPush: false },
  });
  expect(screen.getByRole("status").textContent).toContain("An update brings the new branch in.");
});

test("Enterprise's branch can't be edited", async () => {
  renderTab(true);
  await openRowMenu("odoo/enterprise");
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Edit…" })));
  const branch = within(screen.getByRole("dialog")).getByRole("textbox", { name: "Branch" }) as HTMLInputElement;
  expect(branch.readOnly).toBe(true);
});

test("Detach asks first and says the modules stay installed", async () => {
  del.mockResolvedValue({ data: { update: { id: "u8" } }, response: { ok: true, status: 200 } });
  renderTab(true);
  await openRowMenu("acme/theme");
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Detach…" })));
  const confirm = screen.getByRole("alertdialog", { name: "Detach acme/theme?" });
  expect(confirm.textContent).toContain("Its modules stay installed in the database");
  await act(async () => fireEvent.click(within(confirm).getByRole("button", { name: "Detach" })));
  expect(del).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}/repositories/{repositoryId}", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa", repositoryId: "r2" } },
  });
  expect(screen.getByRole("status").textContent).toContain("acme/theme is detached.");
});
