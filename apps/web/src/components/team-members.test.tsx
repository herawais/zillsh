import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { Role } from "@/lib/roles";
import { TeamMembers } from "./team-members";

const { api, router } = vi.hoisted(() => ({
  api: { PATCH: vi.fn(), DELETE: vi.fn(), POST: vi.fn() },
  router: { refresh: vi.fn(), replace: vi.fn() },
}));
vi.mock("@/lib/api/client", () => ({ api }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/teams/t1/settings/members",
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const me = { userId: "u1", name: "Ada", email: "ada@example.com", joinedAt: "" };
const dan = { userId: "u2", name: "Dan", email: "dan@example.com", joinedAt: "" };
const invite = {
  id: "i1",
  role: "developer" as const,
  createdAt: "2026-12-08T10:00:00Z",
  expiresAt: "2026-12-15T10:00:00Z",
  created: "Dec 8, 2026",
  expires: "Dec 15, 2026",
};

function renderMembers(myRole: Role, danRole: Role, invites: (typeof invite)[] | null = null) {
  render(
    <TeamMembers
      team={{ id: "t1", name: "Ops", role: myRole }}
      members={[
        { ...me, role: myRole },
        { ...dan, role: danRole },
      ]}
      total={2}
      searching={false}
      invites={invites}
      meId="u1"
    />,
  );
}

const row = (name: string) => within(screen.getAllByRole("row").find((r) => r.textContent?.includes(name))!);

async function openMenu(name: string) {
  await act(async () => fireEvent.click(screen.getByRole("button", { name: `Actions for ${name}` })));
}

test("a developer sees others' roles, may only leave, and sees no invites", async () => {
  renderMembers("developer", "admin");
  expect(row("Dan").getByText("admin")).toBeDefined();
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(screen.queryByRole("button", { name: "Actions for Dan" })).toBeNull();
  expect(screen.queryByRole("region", { name: "Invites" })).toBeNull();

  await openMenu("Ada");
  expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Leave team…"]);
});

test("an admin cannot touch an owner, but manages a developer below the owner role", async () => {
  renderMembers("admin", "owner");
  expect(screen.queryByRole("button", { name: "Actions for Dan" })).toBeNull();
  cleanup();

  renderMembers("admin", "developer");
  const options = within(row("Dan").getByRole("combobox", { name: "Role of Dan" })).getAllByRole("option");
  expect(options.map((option) => option.textContent)).toEqual(["admin", "developer"]);
  await openMenu("Dan");
  expect(screen.getByRole("menuitem", { name: "Remove from team…" }).hasAttribute("data-destructive")).toBe(true);
});

test("an owner changes a role through the API, then refreshes the page", async () => {
  api.PATCH.mockResolvedValue({ response: { ok: true, status: 204 } });
  renderMembers("owner", "developer");

  fireEvent.change(screen.getByRole("combobox", { name: "Role of Dan" }), { target: { value: "admin" } });

  expect(api.PATCH).toHaveBeenCalledWith("/teams/{teamId}/members/{userId}", {
    params: { path: { teamId: "t1", userId: "u2" } },
    body: { role: "admin" },
  });
  await vi.waitFor(() => expect(router.refresh).toHaveBeenCalled());
});

test("leaving asks first, shows the API's refusal and stays", async () => {
  api.DELETE.mockResolvedValue({
    error: { message: "A team needs at least one owner" },
    response: { ok: false, status: 409 },
  });
  renderMembers("owner", "owner");

  await openMenu("Ada");
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Leave team…" })));
  const dialog = within(screen.getByRole("alertdialog", { name: "Leave Ops?" }));
  await act(async () => fireEvent.click(dialog.getByRole("button", { name: "Leave team" })));

  expect(api.DELETE).toHaveBeenCalledWith("/teams/{teamId}/members/{userId}", {
    params: { path: { teamId: "t1", userId: "u1" } },
  });
  expect(dialog.getByRole("alert").textContent).toBe("A team needs at least one owner");
  expect(router.replace).not.toHaveBeenCalled();
});

test("search asks the API through the URL; invites are revoked from their row's menu", async () => {
  api.DELETE.mockResolvedValue({ response: { ok: true, status: 204 } });
  renderMembers("owner", "developer", [invite]);

  expect(document.querySelector("[data-pager]")!.textContent).toContain("1–2 of 2");
  fireEvent.change(screen.getByRole("searchbox", { name: "Search members" }), { target: { value: "dan@" } });
  await waitFor(() =>
    expect(router.replace).toHaveBeenCalledWith("/teams/t1/settings/members?q=dan%40", { scroll: false }),
  );

  const invites = within(screen.getByRole("region", { name: "Invites" }));
  expect(invites.getByRole("button", { name: "Create invite link" })).toBeDefined();
  await act(async () =>
    fireEvent.click(invites.getByRole("button", { name: "Actions for the developer invite created Dec 8, 2026" })),
  );
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Revoke invite" })));
  expect(api.DELETE).toHaveBeenCalledWith("/teams/{teamId}/invites/{inviteId}", {
    params: { path: { teamId: "t1", inviteId: "i1" } },
  });
});
