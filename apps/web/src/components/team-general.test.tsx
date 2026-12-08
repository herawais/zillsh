import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { TeamGeneral } from "./team-general";

const { patch, del, router } = vi.hoisted(() => ({
  patch: vi.fn(),
  del: vi.fn(),
  router: { refresh: vi.fn(), replace: vi.fn() },
}));
vi.mock("@/lib/api/client", () => ({ api: { PATCH: patch, DELETE: del } }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const team = { id: "t1", name: "Ops", baseDomain: null, tls: "none" as const, tlsEmail: null };
const save = () => screen.getByRole("button", { name: "Save" });

test("asks for an email only with Let's Encrypt, and saves the name with what is set", async () => {
  patch.mockResolvedValue({ response: { ok: true, status: 200 } });
  render(<TeamGeneral team={team} canEdit />);

  expect(save()).toHaveProperty("disabled", true);
  expect(screen.queryByLabelText("Let's Encrypt email")).toBeNull();
  fireEvent.change(screen.getByLabelText("Base domain"), { target: { value: "zill.test" } });
  fireEvent.change(screen.getByLabelText("Certificates"), { target: { value: "letsencrypt" } });
  fireEvent.change(screen.getByLabelText("Let's Encrypt email"), { target: { value: "ops@example.com" } });
  expect(screen.getByText("Unsaved changes")).toBeDefined();
  fireEvent.click(save());

  expect(patch).toHaveBeenCalledWith("/teams/{teamId}", {
    params: { path: { teamId: "t1" } },
    body: { name: "Ops", baseDomain: "zill.test", tls: "letsencrypt", tlsEmail: "ops@example.com" },
  });
  expect(await screen.findByText("Saved.")).toBeDefined();
  expect(save()).toHaveProperty("disabled", true);
  expect(router.refresh).toHaveBeenCalled();
});

test("renaming a team without a domain sends only the name; Cancel puts the fields back", () => {
  patch.mockResolvedValue({ response: { ok: true, status: 200 } });
  render(<TeamGeneral team={team} canEdit />);

  const name = screen.getByLabelText("Team name");
  fireEvent.change(name, { target: { value: "Scratch" } });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(name).toHaveProperty("value", "Ops");
  expect(save()).toHaveProperty("disabled", true);

  fireEvent.change(name, { target: { value: "Scratch" } });
  fireEvent.click(save());
  expect(patch.mock.calls[0][1].body).toEqual({ name: "Scratch" });
});

test("deleting the team is in the danger zone, after typing its name", async () => {
  del.mockResolvedValue({ response: { ok: true, status: 204 } });
  render(<TeamGeneral team={team} canEdit />);

  expect(screen.getByRole("region", { name: "Danger zone" })).toBeDefined();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Delete team…" })));
  const confirm = screen.getByRole("button", { name: "Delete team" });
  expect(confirm).toHaveProperty("disabled", true);
  fireEvent.change(screen.getByRole("textbox", { name: "Type Ops to confirm" }), { target: { value: "Ops" } });
  await act(async () => fireEvent.click(confirm));

  expect(del).toHaveBeenCalledWith("/teams/{teamId}", { params: { path: { teamId: "t1" } } });
  expect(router.replace).toHaveBeenCalledWith("/");
});

test("others see the settings, but cannot change them or delete the team", () => {
  render(<TeamGeneral team={{ ...team, baseDomain: "zill.test" }} canEdit={false} />);
  expect(screen.getByLabelText("Base domain")).toHaveProperty("disabled", true);
  expect(screen.getByLabelText("Base domain")).toHaveProperty("value", "zill.test");
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.getByText("Only owners can change this team's settings.")).toBeDefined();
});
