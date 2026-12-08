import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { NewProject } from "./new-project";

const { post, router } = vi.hoisted(() => ({ post: vi.fn(), router: { push: vi.fn() } }));
vi.mock("@/lib/api/client", () => ({ api: { POST: post } }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const servers = [{ id: "s1", name: "web-1", status: "ready" }];
const breadcrumb = [{ label: "Ops", href: "/teams/t1" }, { label: "Projects", href: "/teams/t1/projects" }, { label: "New project" }];

test("the form's footer reads Cancel, then Create project, enabled once something is typed", () => {
  render(<NewProject teamId="t1" breadcrumb={breadcrumb} servers={servers} hasBaseDomain />);
  expect(screen.getByRole("heading", { level: 1, name: "New project" })).toBeDefined();
  const buttons = screen.getAllByRole("button").map((button) => button.textContent);
  expect(buttons.slice(-2)).toEqual(["Cancel", "Create project"]);
  expect(screen.getByRole("button", { name: "Create project" })).toHaveProperty("disabled", true);
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "acme" } });
  expect(screen.getByRole("button", { name: "Create project" })).toHaveProperty("disabled", false);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(router.push).toHaveBeenCalledWith("/teams/t1/projects");
});

test("creates the project, then shows its deploy key, webhook URL and secret with instructions", async () => {
  post.mockResolvedValue({
    data: {
      id: "p1",
      name: "acme",
      gitUrl: "git@github.com:acme/addons.git",
      deployKey: "ssh-ed25519 AAAA zill",
      webhookUrl: "https://zill.example.com/api/webhooks/git/p1",
      webhookSecret: "s3cret-s3cret-s3cret",
    },
    response: { ok: true, status: 201 },
  });
  render(<NewProject teamId="t1" breadcrumb={breadcrumb} servers={servers} hasBaseDomain={false} />);

  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "acme" } });
  fireEvent.change(screen.getByLabelText("Git URL"), { target: { value: "git@github.com:acme/addons.git" } });
  fireEvent.change(screen.getByLabelText("Odoo version"), { target: { value: "17.0" } });
  fireEvent.click(screen.getByRole("button", { name: "Create project" }));

  expect(post).toHaveBeenCalledWith("/teams/{teamId}/projects", {
    params: { path: { teamId: "t1" } },
    body: { name: "acme", gitUrl: "git@github.com:acme/addons.git", odooVersion: "17.0", serverId: "s1" },
  });
  expect(await screen.findByRole("heading", { level: 1, name: "Connect acme" })).toBeDefined();
  expect(screen.getByRole("textbox", { name: "Deploy key" })).toHaveProperty("value", "ssh-ed25519 AAAA zill");
  expect(screen.getByRole("textbox", { name: "Webhook URL" })).toHaveProperty(
    "value",
    "https://zill.example.com/api/webhooks/git/p1",
  );
  expect(screen.getByRole("textbox", { name: "Webhook secret" })).toHaveProperty("value", "s3cret-s3cret-s3cret");
  expect(screen.getByText("It is shown only once.")).toBeDefined();
  for (const provider of ["GitHub:", "GitLab:", "Gitea:"]) expect(screen.getByText(provider)).toBeDefined();
  expect(screen.getByText("Set a base domain before the first deploy")).toBeDefined();
  expect(screen.getByRole("link", { name: "Open the project" }).getAttribute("href")).toBe(
    "/teams/t1/projects/p1",
  );
});
