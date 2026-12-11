import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { TeamSwitcher } from "./team-switcher";

const params = vi.hoisted(() => ({ value: {} as { teamId?: string } }));
vi.mock("next/navigation", () => ({ useParams: () => params.value }));

afterEach(cleanup);

const teams = [
  { id: "t1", name: "Ops" },
  { id: "t2", name: "Staging" },
];

test("inside a team, it names the team and lists the others, then All teams and New team", async () => {
  params.value = { teamId: "t1" };
  render(<TeamSwitcher teams={teams} />);

  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Team Ops" })));
  const items = screen.getAllByRole("menuitem");
  expect(items.map((item) => [item.textContent, item.getAttribute("href")])).toEqual([
    ["Ops", "/teams/t1"],
    ["Staging", "/teams/t2"],
    ["All teams", "/teams"],
    ["New team", "/teams/new"],
  ]);
  expect(items[0].getAttribute("aria-current")).toBe("true");
});

test("it remembers the current team as the one / opens, but not a team the user is not in", () => {
  document.cookie = "zill_team=; path=/; max-age=0";
  params.value = { teamId: "t9" };
  const { rerender } = render(<TeamSwitcher teams={teams} />);
  expect(document.cookie).not.toContain("zill_team=");

  params.value = { teamId: "t2" };
  rerender(<TeamSwitcher teams={teams} />);
  expect(document.cookie).toContain("zill_team=t2");
});

test("outside a team, it reads Zillsh and asks for one", () => {
  params.value = {};
  render(<TeamSwitcher teams={teams} />);
  const button = screen.getByRole("button", { name: "Zillsh, choose a team" });
  expect(button.textContent).toBe("Zillsh, choose a team");
  expect(button.querySelector("svg rect")).not.toBeNull(); // the mark
});
