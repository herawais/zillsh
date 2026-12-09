import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { JoinTeam } from "./join-team";

const { post, router } = vi.hoisted(() => ({
  post: vi.fn(),
  router: { replace: vi.fn(), refresh: vi.fn() },
}));
vi.mock("@/lib/api/client", () => ({ api: { POST: post } }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const invite = { token: "tok", teamName: "Ops", role: "developer" as const, expires: "Dec 15, 2026" };
const joined = { data: { id: "t1" }, response: { ok: true, status: 200 } };

test("a visitor without an account creates one, joins and lands in the team", async () => {
  post.mockResolvedValue(joined);
  render(<JoinTeam {...invite} />);

  expect(screen.getByText("You are invited as a developer. The link expires on Dec 15, 2026.")).toBeDefined();
  expect(screen.getByRole("link", { name: "Log in" }).getAttribute("href")).toBe(
    "/login?next=%2Finvite%2Ftok",
  );
  // The kit's form footer: Cancel, then the submit, enabled once something is typed.
  expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
    "Cancel",
    "Create account and join",
  ]);
  expect(screen.getByRole("button", { name: "Create account and join" })).toHaveProperty("disabled", true);
  for (const [label, value] of [
    ["Name", "Dan"],
    ["Email", "dan@example.com"],
    ["Password", "twelve chars!"],
    ["Confirm password", "twelve chars!"],
  ]) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
  fireEvent.click(screen.getByRole("button", { name: "Create account and join" }));

  expect(post).toHaveBeenCalledWith("/invites/{token}/accept", {
    params: { path: { token: "tok" } },
    body: { name: "Dan", email: "dan@example.com", password: "twelve chars!" },
  });
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/teams/t1"));
});

test("a logged-in user joins in one click, and sees the API's refusal", async () => {
  post.mockResolvedValue({
    error: { message: "You are already a member of this team" },
    response: { ok: false, status: 409 },
  });
  render(<JoinTeam {...invite} userName="Ada" />);

  expect(screen.getByText("You are logged in as Ada.")).toBeDefined();
  expect(screen.queryByLabelText("Password")).toBeNull();
  // Nothing to fill in: Join is enabled from the start, after Cancel.
  expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Cancel", "Join"]);
  fireEvent.click(screen.getByRole("button", { name: "Join" }));

  expect(post).toHaveBeenCalledWith("/invites/{token}/accept", {
    params: { path: { token: "tok" } },
    body: {},
  });
  expect(await screen.findByText("You are already a member of this team")).toBeDefined();
  expect(router.replace).not.toHaveBeenCalled();
});
