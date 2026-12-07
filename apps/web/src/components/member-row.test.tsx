import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { Role } from "@/lib/roles";
import { MemberRow } from "./member-row";

const { api, router } = vi.hoisted(() => ({
  api: { PATCH: vi.fn(), DELETE: vi.fn() },
  router: { refresh: vi.fn(), replace: vi.fn() },
}));
vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  api,
}));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderRow(myRole: Role, role: Role, isMe = false) {
  render(
    <table>
      <tbody>
        <MemberRow
          teamId="t1"
          member={{ userId: "u2", name: "Dan", email: "dan@example.com", role }}
          myRole={myRole}
          isMe={isMe}
        />
      </tbody>
    </table>,
  );
  return within(screen.getByRole("row"));
}

test("a developer sees others' roles but no controls", () => {
  const row = renderRow("developer", "admin");
  expect(row.getByText("admin")).toBeDefined();
  expect(row.queryByRole("combobox")).toBeNull();
  expect(row.queryByRole("button")).toBeNull();
});

test("an admin cannot touch an owner, but manages a developer below the owner role", () => {
  expect(renderRow("admin", "owner").queryByRole("button")).toBeNull();
  cleanup();

  const row = renderRow("admin", "developer");
  const options = within(row.getByRole("combobox", { name: "Role of Dan" })).getAllByRole("option");
  expect(options.map((option) => option.textContent)).toEqual(["admin", "developer"]);
  expect(row.getByRole("button", { name: "Remove Dan" })).toBeDefined();
});

test("an owner changes a role through the API, then refreshes the page", async () => {
  api.PATCH.mockResolvedValue({ response: { ok: true, status: 204 } });
  const row = renderRow("owner", "developer");

  fireEvent.change(row.getByRole("combobox", { name: "Role of Dan" }), { target: { value: "admin" } });

  expect(api.PATCH).toHaveBeenCalledWith("/teams/{teamId}/members/{userId}", {
    params: { path: { userId: "u2", teamId: "t1" } },
    body: { role: "admin" },
  });
  await vi.waitFor(() => expect(router.refresh).toHaveBeenCalled());
});

test("leaving shows the API's refusal and stays", async () => {
  api.DELETE.mockResolvedValue({
    error: { message: "A team needs at least one owner" },
    response: { ok: false, status: 409 },
  });
  const row = renderRow("owner", "owner", true);

  fireEvent.click(row.getByRole("button", { name: "Leave team" }));

  expect(await row.findByText("A team needs at least one owner")).toBeDefined();
  expect(router.replace).not.toHaveBeenCalled();
});
