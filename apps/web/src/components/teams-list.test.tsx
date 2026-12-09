import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { TeamsList } from "./teams-list";

const { router } = vi.hoisted(() => ({ router: { push: vi.fn(), replace: vi.fn() } }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/teams",
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const teams = [
  { id: "t1", name: "Ops", role: "owner" as const, baseDomain: "zill.test" },
  { id: "t2", name: "Staging", role: "developer" as const, baseDomain: null },
];

test("someone in no team is asked to create one, inside the list's card", () => {
  render(<TeamsList teams={[]} total={0} searching={false} />);
  const empty = screen.getByText(/You are not in a team yet\. Create your first team/);
  expect(empty.closest('[data-list="primary"]')).not.toBeNull();
  cleanup();
  render(<TeamsList teams={[]} total={0} searching />);
  expect(screen.getByText("No teams match the search.")).toBeDefined();
});

test("each team opens from its row, with the user's role and the base domain", () => {
  render(<TeamsList teams={teams} total={2} searching={false} />);
  expect(screen.getByRole("link", { name: "Ops" }).getAttribute("href")).toBe("/teams/t1");
  const rows = screen.getAllByRole("row").slice(1); // after the header
  expect(rows.map((row) => row.textContent)).toEqual([
    expect.stringMatching(/Ops.*Owner.*zill\.test/),
    expect.stringMatching(/Staging.*Developer.*Not set/),
  ]);
});

test("search asks the API through the URL; the pager shows the total", async () => {
  render(<TeamsList teams={teams} total={27} searching={false} />);
  expect(document.querySelector("[data-pager]")!.textContent).toContain("1–25 of 27");
  fireEvent.change(screen.getByRole("searchbox", { name: "Search teams" }), { target: { value: "sta" } });
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/teams?q=sta", { scroll: false }));
});
