import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { ProjectSettings } from "./project-settings";

const { patch, del, router } = vi.hoisted(() => ({
  patch: vi.fn(),
  del: vi.fn(),
  router: { refresh: vi.fn(), push: vi.fn() },
}));
vi.mock("@/lib/api/client", () => ({ api: { PATCH: patch, DELETE: del } }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const project = {
  id: "p1",
  name: "acme-addons",
  gitUrl: "git@github.com:acme/addons.git",
  odooVersion: "17.0" as const,
  deployKey: "ssh-ed25519 AAAA zill",
  webhookUrl: "https://zill.example.com/api/webhooks/git/p1",
};
const save = () => screen.getByRole("button", { name: "Save" });
const name = () => screen.getByRole("textbox", { name: "Name" });

test("renaming saves only when changed, and Cancel restores the name", async () => {
  patch.mockResolvedValue({ data: project, response: { ok: true, status: 200 } });
  render(<ProjectSettings teamId="t1" project={project} serverName="box-1" canEdit />);

  expect(save()).toHaveProperty("disabled", true);
  fireEvent.change(name(), { target: { value: "acme-renamed" } });
  expect(screen.getByText("Unsaved changes")).toBeDefined();
  expect(save()).toHaveProperty("disabled", false);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(name()).toHaveProperty("value", "acme-addons");
  expect(save()).toHaveProperty("disabled", true);

  fireEvent.change(name(), { target: { value: "acme-renamed" } });
  await act(async () => fireEvent.click(save()));
  expect(patch).toHaveBeenCalledWith("/teams/{teamId}/projects/{projectId}", {
    params: { path: { teamId: "t1", projectId: "p1" } },
    body: { name: "acme-renamed", gitUrl: "git@github.com:acme/addons.git" },
  });
  expect(await screen.findByText("Saved.")).toBeDefined();
  expect(save()).toHaveProperty("disabled", true);
  expect(router.refresh).toHaveBeenCalled();
});

test("a refused name shows the API's reason, and the change stays to fix", async () => {
  patch.mockResolvedValue({ error: { message: "A project with that name exists" }, response: { ok: false, status: 409 } });
  render(<ProjectSettings teamId="t1" project={project} serverName="box-1" canEdit />);
  fireEvent.change(name(), { target: { value: "shop" } });
  await act(async () => fireEvent.click(save()));
  expect(screen.getByText("A project with that name exists")).toBeDefined();
  expect(save()).toHaveProperty("disabled", false);
});

test("the version and server are shown but fixed; git access can be copied", () => {
  render(<ProjectSettings teamId="t1" project={project} serverName="box-1" canEdit />);
  expect(screen.getByRole("combobox", { name: "Odoo version" })).toHaveProperty("disabled", true);
  expect(screen.getByRole("combobox", { name: "Server" })).toHaveProperty("disabled", true);
  expect(screen.getByRole("textbox", { name: "Deploy key" })).toHaveProperty("value", "ssh-ed25519 AAAA zill");
  expect(screen.getByRole("button", { name: "Copy Webhook URL" })).toBeDefined();
});

test("Remove project is in the danger zone, after typing the project's name", async () => {
  del.mockResolvedValue({ response: { ok: true, status: 204 } });
  render(<ProjectSettings teamId="t1" project={project} serverName="box-1" canEdit />);
  expect(screen.getByRole("region", { name: "Danger zone" })).toBeDefined();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Remove project…" })));
  const confirm = screen.getByRole("button", { name: "Remove project" });
  expect(confirm).toHaveProperty("disabled", true);
  fireEvent.change(screen.getByRole("textbox", { name: "Type acme-addons to confirm" }), {
    target: { value: "acme-addons" },
  });
  await act(async () => fireEvent.click(confirm));
  expect(del).toHaveBeenCalledWith("/teams/{teamId}/projects/{projectId}", {
    params: { path: { teamId: "t1", projectId: "p1" } },
  });
  expect(router.push).toHaveBeenCalledWith("/teams/t1/projects");
});

test("developers see the settings and git access, but change nothing", () => {
  render(<ProjectSettings teamId="t1" project={project} serverName="box-1" canEdit={false} />);
  expect(name()).toHaveProperty("disabled", true);
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  expect(screen.queryByRole("region", { name: "Danger zone" })).toBeNull();
  expect(screen.getByRole("textbox", { name: "Deploy key" })).toBeDefined();
});
