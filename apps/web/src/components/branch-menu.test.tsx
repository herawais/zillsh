import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { BranchMenu } from "./branch-menu";

const { patch, del, refresh } = vi.hoisted(() => ({ patch: vi.fn(), del: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { PATCH: patch, DELETE: del } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const ids = { teamId: "t1", projectId: "p1" };
const path = { teamId: "t1", projectId: "p1", branch: "main" };

async function openMenu(branch = "main") {
  await act(async () => fireEvent.click(screen.getByRole("button", { name: `Actions for ${branch}` })));
}

test("an admin may make a branch staging or remove it, but never make it production", async () => {
  render(<BranchMenu {...ids} branch="main" stage="development" role="admin" production={null} />);
  await openMenu();

  expect(screen.getByRole("menuitem", { name: "Make staging" })).toBeDefined();
  expect(screen.getByRole("menuitem", { name: "Remove branch" })).toBeDefined();
  expect(screen.queryByRole("menuitem", { name: /production/ })).toBeNull();
});

test("an admin has nothing to do with the production branch, nor a developer with any", () => {
  render(<BranchMenu {...ids} branch="main" stage="production" role="admin" production="main" />);
  render(<BranchMenu {...ids} branch="dev" stage="development" role="developer" production="main" />);
  expect(screen.queryByRole("button")).toBeNull();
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
  expect((await screen.findByRole("status")).textContent).toBe(
    "main is now staging. It applies from its next build.",
  );
  expect(refresh).toHaveBeenCalled();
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
});

test("removing the production branch asks to type its name; another branch only once", async () => {
  del.mockResolvedValue({ response: { ok: true, status: 202 } });
  render(<BranchMenu {...ids} branch="main" stage="production" role="owner" production="main" />);
  await openMenu();
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Remove branch" })));
  expect(screen.getByRole("button", { name: "Remove branch" })).toHaveProperty("disabled", true);
  fireEvent.change(screen.getByRole("textbox", { name: "Type main to confirm" }), { target: { value: "main" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Remove branch" })));
  expect(del).toHaveBeenCalledWith("/teams/{teamId}/projects/{projectId}/branches/{branch}", { params: { path } });
  cleanup();

  render(<BranchMenu {...ids} branch="dev" stage="development" role="owner" production="main" />);
  await openMenu("dev");
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Remove branch" })));
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.getByRole("button", { name: "Remove branch" })).toHaveProperty("disabled", false);
});

test("a second production branch is offered disabled, naming the one there is", async () => {
  render(<BranchMenu {...ids} branch="dev" stage="development" role="owner" production="main" />);
  await openMenu("dev");
  const item = screen.getByRole("menuitem", { name: /Make production/ });
  expect(item.textContent).toBe("Make production (main already is)");
  expect(item.getAttribute("aria-disabled")).toBe("true");
});
