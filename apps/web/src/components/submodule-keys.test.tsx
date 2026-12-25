import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { SubmoduleKeys, type SubmoduleKey } from "./submodule-keys";

const { post, del, refresh, toast } = vi.hoisted(() => ({
  post: vi.fn(),
  del: vi.fn(),
  refresh: vi.fn(),
  toast: { success: vi.fn() },
}));
vi.mock("@/lib/api/client", () => ({ api: { POST: post, DELETE: del } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("sonner", () => ({ toast }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const key = (id: string, name: string, instances: SubmoduleKey["instances"] = []): SubmoduleKey => ({
  id,
  url: `git@github.com:${name}.git`,
  name,
  publicKey: `ssh-ed25519 AAAA ${id}`,
  instances,
  createdAt: "2026-12-25T10:00:00Z",
});
const used = key("k1", "acme/shared", [{ id: "i1", name: "shop" }]);
const free = key("k2", "acme/two");
const renderTab = (keys: SubmoduleKey[] | null) => render(<SubmoduleKeys teamId="t1" submoduleKeys={keys} />);
const menu = async (name: string, item: string) => {
  await act(async () => fireEvent.click(screen.getByRole("button", { name: `Actions for ${name}` })));
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: item })));
};

test("a row per key: its submodule, URL and the instances that use it, and its public key again", async () => {
  renderTab([used, free]);
  const [first, second] = screen.getAllByRole("row").slice(1);
  expect(first.textContent).toContain("acme/shared");
  expect(first.textContent).toContain("git@github.com:acme/shared.git");
  expect(within(first).getByRole("link", { name: "shop" }).getAttribute("href")).toBe(
    "/teams/t1/instances/i1/repositories",
  );
  expect(second.textContent).toContain("No instance");
  await menu("acme/two", "Show public key");
  const dialog = screen.getByRole("dialog", { name: "Public key for acme/two" });
  expect((within(dialog).getByRole("textbox", { name: "Public key" }) as HTMLInputElement).value).toBe(free.publicKey);
});

test("a developer is told only owners and admins see them", () => {
  renderTab(null);
  expect(document.querySelector("[data-page-message]")!.textContent).toBe(
    "Only owners and admins see the team's submodule keys.",
  );
  expect(screen.queryByRole("button")).toBeNull();
});

test("adds a key by its URL, shows a refusal under it, then the public key with GitHub's steps", async () => {
  renderTab([]);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add submodule key" })));
  const dialog = screen.getByRole("dialog", { name: "Add a submodule key" });
  const url = within(dialog).getByRole("textbox", { name: "Submodule URL" });
  const submit = () => act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Add key" })));
  fireEvent.change(url, { target: { value: " git@github.com:acme/two.git " } });
  post.mockResolvedValueOnce({
    error: { message: "The team already has a key for acme/two" },
    response: { ok: false, status: 409 },
  });
  await submit();
  expect(post).toHaveBeenCalledWith("/teams/{teamId}/submodule-keys", {
    params: { path: { teamId: "t1" } },
    body: { url: "git@github.com:acme/two.git" },
  });
  expect(url.getAttribute("aria-invalid")).toBe("true");
  expect(dialog.querySelector("[data-slot=field-error]")!.textContent).toBe("The team already has a key for acme/two");

  post.mockResolvedValueOnce({ data: free, response: { ok: true, status: 201 } });
  await submit();
  const shown = screen.getByRole("dialog", { name: "Give Zillsh access to acme/two" });
  expect((within(shown).getByRole("textbox", { name: "Public key" }) as HTMLInputElement).value).toBe(free.publicKey);
  expect(shown.textContent).toContain("Settings → Deploy keys → Add deploy key");
  expect(refresh).toHaveBeenCalled();
});

test("deleting asks first; one in use names its instances, also when only the API knows", async () => {
  renderTab([used, free]);
  del.mockResolvedValue({ response: { ok: true, status: 204 } });
  await menu("acme/shared", "Delete…");
  let confirm = screen.getByRole("alertdialog", { name: "Delete the key for acme/shared?" });
  expect(confirm.textContent).toContain("Repositories of shop use it.");
  await act(async () => fireEvent.click(within(confirm).getByRole("button", { name: "Delete key" })));
  expect(del.mock.calls[0][1]).toEqual({ params: { path: { teamId: "t1", keyId: "k1" } }, body: { confirm: true } });

  del.mockResolvedValueOnce({
    error: { message: "Repositories of staging use this key", code: "in_use", instances: [{ id: "i2", name: "staging" }] },
    response: { ok: false, status: 409 },
  });
  await menu("acme/two", "Delete…");
  confirm = screen.getByRole("alertdialog", { name: "Delete the key for acme/two?" });
  await act(async () => fireEvent.click(within(confirm).getByRole("button", { name: "Delete key" })));
  expect(del.mock.calls[1][1].body).toEqual({ confirm: false });
  expect(confirm.textContent).toContain("Repositories of staging use it.");
  await act(async () => fireEvent.click(within(confirm).getByRole("button", { name: "Delete key" })));
  expect(del.mock.calls[2][1].body).toEqual({ confirm: true });
});
