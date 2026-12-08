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

test("inside a team, it names the team and lists the others with Create team", async () => {
  params.value = { teamId: "t1" };
  render(<TeamSwitcher teams={teams} />);

  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Team Ops" })));
  const items = screen.getAllByRole("menuitem");
  expect(items.map((item) => [item.textContent, item.getAttribute("href")])).toEqual([
    ["Ops", "/teams/t1"],
    ["Staging", "/teams/t2"],
    ["Create team", "/teams/new"],
  ]);
  expect(items[0].getAttribute("aria-current")).toBe("true");
});

test("outside a team, it asks for one", () => {
  params.value = {};
  render(<TeamSwitcher teams={teams} />);
  expect(screen.getByRole("button", { name: "Choose a team" })).toBeDefined();
});
