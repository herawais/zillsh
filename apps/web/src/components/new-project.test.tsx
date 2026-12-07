import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { NewProject } from "./new-project";

const { post } = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { POST: post } }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const servers = [{ id: "s1", name: "web-1", status: "ready" }];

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
  render(<NewProject teamId="t1" servers={servers} hasBaseDomain={false} />);

  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "acme" } });
  fireEvent.change(screen.getByLabelText("Git URL"), { target: { value: "git@github.com:acme/addons.git" } });
  fireEvent.change(screen.getByLabelText("Odoo version"), { target: { value: "17.0" } });
  fireEvent.click(screen.getByRole("button", { name: "Create project" }));

  expect(post).toHaveBeenCalledWith("/teams/{teamId}/projects", {
    params: { path: { teamId: "t1" } },
    body: { name: "acme", gitUrl: "git@github.com:acme/addons.git", odooVersion: "17.0", serverId: "s1" },
  });
  expect(await screen.findByLabelText("Deploy key")).toHaveProperty("value", "ssh-ed25519 AAAA zill");
  expect(screen.getByLabelText("Webhook URL")).toHaveProperty(
    "value",
    "https://zill.example.com/api/webhooks/git/p1",
  );
  expect(screen.getByLabelText("Webhook secret")).toHaveProperty("value", "s3cret-s3cret-s3cret");
  expect(screen.getByText("It is shown only once.")).toBeDefined();
  for (const provider of ["GitHub:", "GitLab:", "Gitea:"]) expect(screen.getByText(provider)).toBeDefined();
  expect(screen.getByText("Set a base domain before the first deploy")).toBeDefined();
  expect(screen.getByRole("link", { name: "Open the project" }).getAttribute("href")).toBe(
    "/teams/t1/projects/p1",
  );
});
