import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { InstancesViewSwitch } from "./instances-view-switch";

const route = vi.hoisted(() => ({ search: "", replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: route.replace, refresh: route.refresh }),
  usePathname: () => "/teams/t1/instances",
  useSearchParams: () => new URLSearchParams(route.search),
}));

beforeEach(() => {
  document.cookie = "zill_instances_view=; path=/; max-age=0";
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  route.search = "";
});

test("a 28px switch of two icons named List and Cards, in a group named View", () => {
  render(<InstancesViewSwitch view="list" />);
  const group = screen.getByRole("group", { name: "View" });
  const list = screen.getByRole("button", { name: "List" });
  const cards = screen.getByRole("button", { name: "Cards" });
  expect(group.contains(list) && group.contains(cards)).toBe(true);
  expect(list.getAttribute("aria-pressed")).toBe("true");
  expect(cards.getAttribute("aria-pressed")).toBe("false");
  for (const button of [list, cards]) {
    expect(button.textContent).toBe(""); // an icon alone
    expect(button.className).toContain("w-7");
  }
});

test("Cards puts ?view=cards in the URL and keeps the choice in a cookie; the list takes ?view= out", async () => {
  route.search = "q=shop&status=running";
  const { rerender } = render(<InstancesViewSwitch view="list" />);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Cards" })));
  expect(route.replace).toHaveBeenLastCalledWith("/teams/t1/instances?q=shop&status=running&view=cards", {
    scroll: false,
  });
  expect(document.cookie).toContain("zill_instances_view=cards");

  route.search = "view=cards";
  rerender(<InstancesViewSwitch view="cards" />);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "List" })));
  expect(route.replace).toHaveBeenLastCalledWith("/teams/t1/instances", { scroll: false });
  expect(document.cookie).toContain("zill_instances_view=list");
});

test("cards from the cookie, at a URL without ?view=: the list keeps the URL and renders the page anew", async () => {
  render(<InstancesViewSwitch view="cards" />);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "List" })));
  expect(route.replace).not.toHaveBeenCalled();
  expect(route.refresh).toHaveBeenCalledOnce();
  expect(document.cookie).toContain("zill_instances_view=list");
});

test("the view shown already does nothing", async () => {
  render(<InstancesViewSwitch view="list" />);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "List" })));
  expect(route.replace).not.toHaveBeenCalled();
});
