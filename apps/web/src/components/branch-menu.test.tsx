import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { BranchMenu } from "./branch-menu";

const { post, patch, del, router } = vi.hoisted(() => ({
  post: vi.fn(),
  patch: vi.fn(),
  del: vi.fn(),
  router: { refresh: vi.fn(), push: vi.fn() },
}));
vi.mock("@/lib/api/client", () => ({ api: { POST: post, PATCH: patch, DELETE: del } }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const onNotice = vi.fn();
const ids = { teamId: "t1", projectId: "p1", onNotice };
const path = { teamId: "t1", projectId: "p1", branch: "main" };

async function openMenu(branch = "main") {
  await act(async () => fireEvent.click(screen.getByRole("button", { name: `Actions for ${branch}` })));
}

const itemNames = () => screen.getAllByRole("menuitem").map((item) => item.textContent);

test("an owner deploys, changes the stage, and finds Remove branch last, in red", async () => {
  render(<BranchMenu {...ids} branch="main" stage="development" role="owner" production={null} />);
  await openMenu();
  expect(itemNames()).toEqual(["Deploy", "Make production", "Make staging", "Remove branch…"]);
  expect(screen.getByRole("menuitem", { name: "Remove branch…" }).hasAttribute("data-destructive")).toBe(true);
});

test("an admin may make a branch staging or remove it, but never make it production", async () => {
  render(<BranchMenu {...ids} branch="main" stage="development" role="admin" production={null} />);
  await openMenu();
  expect(itemNames()).toEqual(["Deploy", "Make staging", "Remove branch…"]);
});

test("an admin may only deploy the production branch; a developer has no menu at all", async () => {
  render(<BranchMenu {...ids} branch="main" stage="production" role="admin" production="main" />);
  await openMenu();
  expect(itemNames()).toEqual(["Deploy"]);
  cleanup();

  render(<BranchMenu {...ids} branch="dev" stage="development" role="developer" production="main" />);
  expect(screen.queryByRole("button")).toBeNull();
});

test("Deploy queues a build of the branch and opens its log", async () => {
  post.mockResolvedValue({ data: { id: "b7" }, response: { ok: true, status: 201 } });
  render(<BranchMenu {...ids} branch="main" stage="development" role="owner" production={null} />);
  await openMenu();
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Deploy" })));

  expect(post).toHaveBeenCalledWith("/teams/{teamId}/projects/{projectId}/branches/{branch}/builds", {
    params: { path },
  });
  expect(router.push).toHaveBeenCalledWith("/teams/t1/projects/p1/builds/b7");
});

test("a refused deploy is reported as an alert", async () => {
  post.mockResolvedValue({ error: { message: "Set the team's base domain first" }, response: { ok: false, status: 409 } });
  render(<BranchMenu {...ids} branch="main" stage="development" role="owner" production={null} />);
  await openMenu();
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Deploy" })));
  expect(onNotice).toHaveBeenCalledWith({ tone: "alert", text: "Set the team's base domain first" });
  expect(router.push).not.toHaveBeenCalled();
});

test("another stage applies at once, and says it waits for the next build", async () => {
  patch.mockResolvedValue({ response: { ok: true, status: 200 } });
  render(<BranchMenu {...ids} branch="main" stage="development" role="owner" production={null} />);
  await openMenu();
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Make staging" })));

  expect(patch).toHaveBeenCalledWith("/teams/{teamId}/projects/{projectId}/branches/{branch}", {
    params: { path },
    body: { stage: "staging" },
  });
  expect(onNotice).toHaveBeenCalledWith({
    tone: "status",
    text: "main is now staging. It applies from its next build.",
  });
  expect(router.refresh).toHaveBeenCalled();
});

test("making a branch production asks to type its name", async () => {
  patch.mockResolvedValue({ response: { ok: true, status: 200 } });
  render(<BranchMenu {...ids} branch="main" stage="development" role="owner" production={null} />);
  await openMenu();
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Make production" })));

  expect(screen.getByRole("alertdialog", { name: "Make main production?" })).toBeDefined();
  const confirm = screen.getByRole("button", { name: "Make production" });
  const typed = screen.getByRole("textbox", { name: "Type main to confirm" });
  fireEvent.change(typed, { target: { value: "mai" } });
  expect(confirm).toHaveProperty("disabled", true);
  fireEvent.change(typed, { target: { value: "main" } });
  expect(confirm).toHaveProperty("disabled", false);
  expect(patch).not.toHaveBeenCalled();

  await act(async () => fireEvent.click(confirm));
  expect(patch).toHaveBeenCalledWith(expect.anything(), { params: { path }, body: { stage: "production" } });
  expect(onNotice).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringMatching(/^main is now production/) }));
});

test("removing the production branch asks to type its name; another branch only once", async () => {
  del.mockResolvedValue({ response: { ok: true, status: 202 } });
  render(<BranchMenu {...ids} branch="main" stage="production" role="owner" production="main" />);
  await openMenu();
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Remove branch…" })));
  expect(screen.getByRole("button", { name: "Remove branch" })).toHaveProperty("disabled", true);
  fireEvent.change(screen.getByRole("textbox", { name: "Type main to confirm" }), { target: { value: "main" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Remove branch" })));
  expect(del).toHaveBeenCalledWith("/teams/{teamId}/projects/{projectId}/branches/{branch}", { params: { path } });
  expect(onNotice).toHaveBeenCalledWith({ tone: "status", text: "main is being removed." });
  cleanup();

  render(<BranchMenu {...ids} branch="dev" stage="development" role="owner" production="main" />);
  await openMenu("dev");
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Remove branch…" })));
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.getByRole("button", { name: "Remove branch" })).toHaveProperty("disabled", false);
});

test("a refused change stays in its dialog with the API's reason", async () => {
  del.mockResolvedValue({ error: { message: "Only owners remove production" }, response: { ok: false, status: 403 } });
  render(<BranchMenu {...ids} branch="dev" stage="development" role="owner" production="main" />);
  await openMenu("dev");
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Remove branch…" })));
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Remove branch" })));
  expect(screen.getByRole("alert").textContent).toBe("Only owners remove production");
  expect(router.refresh).not.toHaveBeenCalled();
});

test("a second production branch is offered disabled, naming the one there is", async () => {
  render(<BranchMenu {...ids} branch="dev" stage="development" role="owner" production="main" />);
  await openMenu("dev");
  const item = screen.getByRole("menuitem", { name: /Make production/ });
  expect(item.textContent).toBe("Make production (main already is)");
  expect(item.getAttribute("aria-disabled")).toBe("true");
});
