import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { TeamsList } from "./teams-list";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

afterEach(cleanup);

test("someone in no team is asked to create one, inside the list's card", () => {
  render(<TeamsList teams={[]} />);
  const empty = screen.getByText(/You are not in a team yet\. Create your first team/);
  expect(empty.closest("[data-list]")).not.toBeNull();
  expect(screen.getByRole("searchbox", { name: "Search teams" })).toBeDefined();
});

test("each team opens from its row, with the user's role and the base domain", () => {
  render(
    <TeamsList
      teams={[
        { id: "t1", name: "Ops", role: "owner", baseDomain: "zill.test" },
        { id: "t2", name: "Staging", role: "developer", baseDomain: null },
      ]}
    />,
  );
  expect(screen.getByRole("link", { name: "Ops" }).getAttribute("href")).toBe("/teams/t1");
  const rows = screen.getAllByRole("row").slice(1); // after the header
  expect(rows.map((row) => row.textContent)).toEqual([
    expect.stringMatching(/Ops.*Owner.*zill\.test/),
    expect.stringMatching(/Staging.*Developer.*Not set/),
  ]);
});
