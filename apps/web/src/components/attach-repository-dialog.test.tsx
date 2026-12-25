import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { components } from "@/lib/api/schema";
import { AttachRepositoryDialog, ENTERPRISE_URL } from "./attach-repository-dialog";
import type { SubmoduleKey } from "./submodule-keys";

const { get, post, patch, push, refresh } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("@/lib/api/client", () => ({ api: { GET: get, POST: post, PATCH: patch } }));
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
  submoduleKeyIds: [],
  createdAt: "2026-12-10T10:00:00Z",
  ...fields,
});

function renderDialog(instance = shop, hasEnterprise = false, submoduleKeys: SubmoduleKey[] = []) {
  const onOpenChange = vi.fn();
  render(
    <AttachRepositoryDialog teamId="t1" instance={instance} hasEnterprise={hasEnterprise} submoduleKeys={submoduleKeys} open onOpenChange={onOpenChange} />,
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

const listed = (branches: string[], defaultBranch: string | null = "main", truncated = false) => ({
  data: { branches, defaultBranch, truncated },
  response: { ok: true, status: 200 },
});
const refused = (message: string) => ({ error: { statusCode: 422, message }, response: { ok: false, status: 422 } });
const branchList = (dialog: HTMLElement) => within(dialog).getByRole("combobox", { name: "Branch" }) as HTMLSelectElement;

test("an HTTPS repository lists its branches once its URL is typed, its default picked; the one picked is attached", async () => {
  get.mockResolvedValue(listed(["17.0", "develop", "main"], "develop"));
  const { dialog } = renderDialog();
  fireEvent.change(field(dialog, "URL"), { target: { value: "https://github.com/OCA/web.git" } });
  await act(async () => fireEvent.blur(field(dialog, "URL")));
  expect(get).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}/repositories/branches", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa" }, query: { url: "https://github.com/OCA/web.git" } },
  });
  const list = branchList(dialog);
  expect(Array.from(list.options).map((option) => option.textContent)).toEqual(["17.0", "develop", "main"]);
  expect(list.value).toBe("develop");

  fireEvent.change(list, { target: { value: "17.0" } });
  post.mockResolvedValueOnce({ data: attached({ url: "https://github.com/OCA/web.git", branch: "17.0" }), response: { ok: true, status: 201 } });
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Attach" })));
  expect(post).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}/repositories", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa" } },
    body: { kind: "addons", url: "https://github.com/OCA/web.git", branch: "17.0", updateOnPush: true },
  });
  // An HTTPS repository's branch is picked already: the second view has no "I've added it".
  const second = await screen.findByRole("dialog", { name: "Give Zillsh access to acme/addons" });
  expect(within(second).queryByRole("button", { name: "I've added it" })).toBeNull();
});

test("when the list can't load, its message shows and a typed name still works; a new URL sets the list aside", async () => {
  get.mockResolvedValueOnce(refused("Zillsh can't read this repository over HTTPS. Attach it with its SSH address and a deploy key."));
  const { dialog } = renderDialog();
  fireEvent.change(field(dialog, "URL"), { target: { value: "https://github.com/acme/private.git" } });
  await act(async () => fireEvent.blur(field(dialog, "URL")));
  expect(within(dialog).queryByRole("combobox", { name: "Branch" })).toBeNull();
  expect(within(dialog).getByText(/Attach it with its SSH address and a deploy key/)).toBeDefined();
  fireEvent.change(field(dialog, "Branch"), { target: { value: "release" } });
  expect(field(dialog, "Branch").value).toBe("release");

  // Listed, then the URL changes: back to the text field, until it is left again.
  get.mockResolvedValueOnce(listed(["main", "release"]));
  fireEvent.change(field(dialog, "URL"), { target: { value: "https://github.com/acme/public.git" } });
  await act(async () => fireEvent.blur(field(dialog, "URL")));
  // The name typed is in the list: it stays picked.
  expect(branchList(dialog).value).toBe("release");
  fireEvent.change(field(dialog, "URL"), { target: { value: "https://github.com/acme/other.git" } });
  expect(field(dialog, "Branch").value).toBe("release");

  // "Type a name instead" sets a list aside.
  get.mockResolvedValueOnce(listed(["main"]));
  await act(async () => fireEvent.blur(field(dialog, "URL")));
  fireEvent.click(within(dialog).getByRole("button", { name: "Type a name instead" }));
  expect(field(dialog, "Branch").value).toBe("main");
});

test("an SSH URL or Enterprise lists nothing before attaching", async () => {
  const { dialog } = renderDialog();
  fireEvent.change(field(dialog, "URL"), { target: { value: "git@github.com:acme/addons.git" } });
  await act(async () => fireEvent.blur(field(dialog, "URL")));
  expect(get).not.toHaveBeenCalled();
  expect(dialog.textContent).toContain("Zillsh lists the branches of an SSH repository once its deploy key is added, after Attach.");

  fireEvent.change(field(dialog, "URL"), { target: { value: "" } });
  await act(async () => fireEvent.click(within(dialog).getByRole("radio", { name: /^Odoo Enterprise/ })));
  await act(async () => fireEvent.blur(field(dialog, "URL")));
  expect(get).not.toHaveBeenCalled();
  expect(field(dialog, "Branch").readOnly).toBe(true);
});

test("SSH: I've added it lists the branches, the attached one picked; a branch picked is saved before Deploy it", async () => {
  const { dialog } = renderDialog();
  fireEvent.change(field(dialog, "URL"), { target: { value: "git@github.com:acme/addons.git" } });
  post.mockResolvedValueOnce({ data: attached({}), response: { ok: true, status: 201 } });
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Attach" })));
  const second = await screen.findByRole("dialog", { name: "Give Zillsh access to acme/addons" });
  expect(field(second, "Branch").value).toBe("main");

  // Before the key is on the repository: its message, and the typed branch stays.
  get.mockResolvedValueOnce(refused("Zillsh can't read this repository. Add the deploy key to it, then try again."));
  await act(async () => fireEvent.click(within(second).getByRole("button", { name: "I've added it" })));
  expect(get).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}/repositories/{repositoryId}/branches", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa", repositoryId: "r1" } },
  });
  expect(second.textContent).toContain("Zillsh can't read this repository. Add the deploy key to it, then try again.");
  expect(field(second, "Branch").value).toBe("main");

  get.mockResolvedValueOnce(listed(["main", "staging"]));
  await act(async () => fireEvent.click(within(second).getByRole("button", { name: "I've added it" })));
  expect(branchList(second).value).toBe("main");
  fireEvent.change(branchList(second), { target: { value: "staging" } });
  expect(second.textContent).toContain("Deploy it, or Later, saves staging as the branch first.");

  patch.mockResolvedValueOnce({ data: { repository: attached({ branch: "staging" }), update: null }, response: { ok: true, status: 200 } });
  post.mockResolvedValueOnce({ data: { update: { id: "u7" } }, response: { ok: true, status: 202 } });
  await act(async () => fireEvent.click(within(second).getByRole("button", { name: "Deploy it" })));
  expect(patch).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}/repositories/{repositoryId}", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa", repositoryId: "r1" } },
    body: { branch: "staging" },
  });
  await vi.waitFor(() =>
    expect(post).toHaveBeenLastCalledWith("/teams/{teamId}/instances/{instanceId}/updates", {
      params: { path: { teamId: "t1", instanceId: "k3x9m2pa" } },
      body: { upgrade: "none" },
    }),
  );
  expect(patch.mock.invocationCallOrder[0]).toBeLessThan(post.mock.invocationCallOrder.at(-1)!);
});

test("SSH: without the attached branch in the repository, the default is picked; a refused branch shows and nothing deploys", async () => {
  const { dialog, onOpenChange } = renderDialog();
  fireEvent.change(field(dialog, "URL"), { target: { value: "git@github.com:acme/addons.git" } });
  post.mockResolvedValueOnce({ data: attached({}), response: { ok: true, status: 201 } });
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Attach" })));
  const second = await screen.findByRole("dialog", { name: "Give Zillsh access to acme/addons" });

  get.mockResolvedValueOnce(listed(["master", "v2"], "master"));
  await act(async () => fireEvent.click(within(second).getByRole("button", { name: "I've added it" })));
  expect(branchList(second).value).toBe("master");

  patch.mockResolvedValueOnce({
    error: { statusCode: 400, message: ["branch must be a branch name"] },
    response: { ok: false, status: 400 },
  });
  await act(async () => fireEvent.click(within(second).getByRole("button", { name: "Later" })));
  expect(within(second).getByText("branch must be a branch name")).toBeDefined();
  expect(onOpenChange).not.toHaveBeenCalledWith(false);
  expect(post).toHaveBeenCalledTimes(1);
});

const sharedKey: SubmoduleKey = {
  id: "k1",
  url: "git@github.com:acme/shared.git",
  name: "acme/shared",
  publicKey: "ssh-ed25519 AAAA k1",
  instances: [],
  createdAt: "2026-12-10T10:00:00Z",
};

test("submodule keys show only while the team has some, none chosen, and the chosen ones are sent", async () => {
  expect(within(renderDialog().dialog).queryByRole("group", { name: "Submodule keys" })).toBeNull();
  cleanup();
  const { dialog } = renderDialog(shop, false, [sharedKey]);
  const box = within(dialog).getByRole("checkbox", { name: "acme/shared" });
  expect(box.getAttribute("aria-checked")).toBe("false");
  await act(async () => fireEvent.click(box));
  fireEvent.change(field(dialog, "URL"), { target: { value: "git@github.com:acme/addons.git" } });
  post.mockResolvedValueOnce({ data: attached({ submoduleKeyIds: ["k1"] }), response: { ok: true, status: 201 } });
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Attach" })));
  expect(post.mock.calls[0][1].body).toEqual({
    kind: "addons",
    url: "git@github.com:acme/addons.git",
    branch: "main",
    updateOnPush: true,
    submoduleKeyIds: ["k1"],
  });
});

test("a key added from the form is chosen there, and the form keeps what was typed", async () => {
  const { dialog } = renderDialog(shop, false, [sharedKey]);
  fireEvent.change(field(dialog, "URL"), { target: { value: "git@github.com:acme/addons.git" } });
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Add submodule key" })));
  const add = screen.getByRole("dialog", { name: "Add a submodule key" });
  fireEvent.change(field(add, "Submodule URL"), { target: { value: "git@github.com:acme/two.git" } });
  post.mockResolvedValueOnce({ data: { ...sharedKey, id: "k2", name: "acme/two" }, response: { ok: true, status: 201 } });
  await act(async () => fireEvent.click(within(add).getByRole("button", { name: "Add key" })));
  // Only the key: its form doesn't submit the one behind it.
  expect(post.mock.calls.map(([path]) => path)).toEqual(["/teams/{teamId}/submodule-keys"]);
  const shown = screen.getByRole("dialog", { name: "Give Zillsh access to acme/two" });
  await act(async () => fireEvent.click(within(shown).getByRole("button", { name: "Close" })));

  post.mockResolvedValueOnce({ data: attached({}), response: { ok: true, status: 201 } });
  await act(async () =>
    fireEvent.click(within(screen.getByRole("dialog", { name: "Attach a repository" })).getByRole("button", { name: "Attach" })),
  );
  expect(post.mock.calls[1][1].body).toMatchObject({ url: "git@github.com:acme/addons.git", submoduleKeyIds: ["k2"] });
});
