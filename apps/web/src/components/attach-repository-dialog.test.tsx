import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { components } from "@/lib/api/schema";
import { AttachRepositoryDialog, ENTERPRISE_URL } from "./attach-repository-dialog";

const { post, push, refresh } = vi.hoisted(() => ({ post: vi.fn(), push: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { POST: post } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const shop = { id: "k3x9m2pa", name: "shop", production: false, odooVersion: "17.0" };

const attached = (fields: Partial<components["schemas"]["AttachedRepositoryDto"]>) => ({
  id: "r1",
  instanceId: "k3x9m2pa",
  position: 0,
  kind: "addons" as const,
  url: "git@github.com:acme/addons.git",
  name: "acme/addons",
  branch: "main",
  deployKey: "ssh-ed25519 AAAAC3Nza zillsh-r1",
  webhookUrl: "http://localhost:3000/api/webhooks/repositories/r1",
  webhookSecret: "whsec-123",
  updateOnPush: true,
  deployedCommit: null,
  deployedMessage: null,
  deployedAt: null,
  target: null,
  requirements: null,
  createdAt: "2026-12-10T10:00:00Z",
  ...fields,
});

function renderDialog(instance = shop, hasEnterprise = false) {
  const onOpenChange = vi.fn();
  render(
    <AttachRepositoryDialog teamId="t1" instance={instance} hasEnterprise={hasEnterprise} open onOpenChange={onOpenChange} />,
  );
  return { dialog: screen.getByRole("dialog", { name: "Attach a repository" }), onOpenChange };
}

const field = (dialog: HTMLElement, name: string) => within(dialog).getByRole("textbox", { name }) as HTMLInputElement;

test("first the kind, the URL, the branch (main) and Update on push (on off production)", () => {
  const { dialog } = renderDialog();
  const kinds = within(dialog).getAllByRole("radio");
  expect(kinds.map((radio) => radio.getAttribute("aria-checked"))).toEqual(["true", "false"]);
  expect(within(dialog).getByRole("radio", { name: /^Addons/ })).toBe(kinds[0]);
  expect(within(dialog).getByRole("radio", { name: /^Odoo Enterprise/ })).toBe(kinds[1]);
  expect(field(dialog, "URL").value).toBe("");
  expect(field(dialog, "Branch").value).toBe("main");
  expect(field(dialog, "Branch").readOnly).toBe(false);
  expect(within(dialog).getByRole("switch", { name: "Update on push" }).getAttribute("aria-checked")).toBe("true");
  expect(within(dialog).getAllByRole("button").map((button) => button.textContent).slice(-2)).toEqual([
    "Cancel",
    "Attach",
  ]);
});

test("on production, Update on push starts off", () => {
  const { dialog } = renderDialog({ ...shop, production: true });
  expect(within(dialog).getByRole("switch", { name: "Update on push" }).getAttribute("aria-checked")).toBe("false");
});

test("Enterprise prefills Odoo's URL and locks the branch to the version; back to Addons undoes it", async () => {
  const { dialog } = renderDialog();
  await act(async () => fireEvent.click(within(dialog).getByRole("radio", { name: /^Odoo Enterprise/ })));
  expect(field(dialog, "URL").value).toBe(ENTERPRISE_URL);
  expect(ENTERPRISE_URL).toBe("git@github.com:odoo/enterprise.git");
  expect(field(dialog, "Branch").value).toBe("17.0");
  expect(field(dialog, "Branch").readOnly).toBe(true);
  expect(within(dialog).getByText("Locked to the instance's Odoo version.")).toBeDefined();
  fireEvent.change(field(dialog, "Branch"), { target: { value: "master" } });
  expect(field(dialog, "Branch").value).toBe("17.0");

  post.mockResolvedValue({ data: attached({ kind: "enterprise", name: "odoo/enterprise", branch: "17.0", updateOnPush: false }), response: { ok: true, status: 201 } });
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Attach" })));
  expect(post).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}/repositories", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa" } },
    body: { kind: "enterprise", url: ENTERPRISE_URL, branch: "17.0", updateOnPush: false },
  });
});

test("switching back to Addons clears Odoo's URL and unlocks the branch", async () => {
  const { dialog } = renderDialog();
  await act(async () => fireEvent.click(within(dialog).getByRole("radio", { name: /^Odoo Enterprise/ })));
  await act(async () => fireEvent.click(within(dialog).getByRole("radio", { name: /^Addons/ })));
  expect(field(dialog, "URL").value).toBe("");
  expect(field(dialog, "Branch").value).toBe("main");
  expect(field(dialog, "Branch").readOnly).toBe(false);
});

test("with an Enterprise repository attached, Enterprise can't be chosen again", () => {
  const { dialog } = renderDialog(shop, true);
  const enterprise = within(dialog).getByRole("radio", { name: /^Odoo Enterprise/ });
  expect(enterprise.hasAttribute("data-disabled") || enterprise.getAttribute("aria-disabled") === "true").toBe(true);
  expect(within(dialog).getByText("Already attached: an instance has one.")).toBeDefined();
});

test("Attach turns the dialog into the deploy key and webhook, then Deploy it queues an update", async () => {
  const { dialog } = renderDialog();
  fireEvent.change(field(dialog, "URL"), { target: { value: " git@github.com:acme/addons.git " } });
  fireEvent.change(field(dialog, "Branch"), { target: { value: "17.0-dev" } });
  post.mockResolvedValueOnce({ data: attached({ branch: "17.0-dev" }), response: { ok: true, status: 201 } });
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Attach" })));

  expect(post).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}/repositories", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa" } },
    body: { kind: "addons", url: "git@github.com:acme/addons.git", branch: "17.0-dev", updateOnPush: true },
  });
  expect(refresh).toHaveBeenCalled();

  const second = await screen.findByRole("dialog", { name: "Give Zillsh access to acme/addons" });
  expect(field(second, "Deploy key").value).toBe("ssh-ed25519 AAAAC3Nza zillsh-r1");
  expect(second.textContent).toContain(
    "Add it to the repository as a read-only deploy key (GitHub: Settings → Deploy keys).",
  );
  expect(field(second, "Webhook URL").value).toBe("http://localhost:3000/api/webhooks/repositories/r1");
  expect(field(second, "Webhook secret").value).toBe("whsec-123");
  expect(second.textContent).toContain("Content type application/json, push events only.");
  for (const name of ["Copy Deploy key", "Copy Webhook URL", "Copy Webhook secret"])
    expect(within(second).getByRole("button", { name })).toBeDefined();
  expect(within(second).getAllByRole("button").map((button) => button.textContent).slice(-2)).toEqual([
    "Later",
    "Deploy it",
  ]);

  post.mockResolvedValueOnce({ data: { update: { id: "u7" } }, response: { ok: true, status: 202 } });
  await act(async () => fireEvent.click(within(second).getByRole("button", { name: "Deploy it" })));
  expect(post).toHaveBeenLastCalledWith("/teams/{teamId}/instances/{instanceId}/updates", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa" } },
    body: { upgrade: "none" },
  });
  await vi.waitFor(() => expect(push).toHaveBeenCalledWith("/teams/t1/instances/k3x9m2pa/updates/u7"));
});

test("without Update on push, the second view shows the key only; Later closes it", async () => {
  const { dialog, onOpenChange } = renderDialog();
  fireEvent.change(field(dialog, "URL"), { target: { value: "git@github.com:acme/addons.git" } });
  fireEvent.click(within(dialog).getByRole("switch", { name: "Update on push" }));
  post.mockResolvedValue({ data: attached({ updateOnPush: false }), response: { ok: true, status: 201 } });
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Attach" })));

  const second = await screen.findByRole("dialog", { name: "Give Zillsh access to acme/addons" });
  expect(within(second).queryByRole("textbox", { name: "Webhook URL" })).toBeNull();
  expect(within(second).queryByRole("textbox", { name: "Webhook secret" })).toBeNull();
  fireEvent.click(within(second).getByRole("button", { name: "Later" }));
  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(post).toHaveBeenCalledTimes(1);
});

test("the API's refusal shows under its field", async () => {
  const { dialog } = renderDialog();
  fireEvent.change(field(dialog, "URL"), { target: { value: "acme" } });
  post.mockResolvedValue({
    error: { statusCode: 400, message: ["url must be an SSH or HTTPS git URL"] },
    response: { ok: false, status: 400 },
  });
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Attach" })));
  expect(field(dialog, "URL").getAttribute("aria-invalid")).toBe("true");
  expect(within(dialog).getByText("url must be an SSH or HTTPS git URL")).toBeDefined();
});
