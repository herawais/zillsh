import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { ActivityList, type ActivityRow } from "./activity-list";

const { router, search } = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn() },
  search: { value: "" },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/teams/t1/activity",
  useSearchParams: () => new URLSearchParams(search.value),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  search.value = "";
});

const row = (fields: Partial<ActivityRow>): ActivityRow => ({
  id: "1",
  kind: "update.succeeded",
  message: "Update of shop succeeded",
  link: "/teams/t1/instances/k3x9m2pa/updates/u1",
  instanceId: "k3x9m2pa",
  relatedInstanceId: null,
  serverId: null,
  actor: { id: "u1", name: "Ada" },
  createdAt: "2026-12-08T12:00:00Z",
  when: "Dec 8, 2026, 12:00 PM",
  ...fields,
});
const instances = [{ id: "k3x9m2pa", name: "shop" }];

test("a page of activity: each row links to what it names, with its instance, and the pager shows the total", () => {
  render(
    <ActivityList
      rows={[row({}), row({ id: "2", link: null, instanceId: null, actor: null })]}
      total={60}
      searching={false}
      instances={instances}
    />,
  );
  expect(screen.getByRole("link", { name: "Update of shop succeeded" }).getAttribute("href")).toBe(
    "/teams/t1/instances/k3x9m2pa/updates/u1",
  );
  expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
    "What",
    "Instance",
    "By",
    "When",
  ]);
  const rows = screen.getAllByRole("row").slice(1);
  expect(rows[0].textContent).toMatch(/shop.*Ada/);
  expect(rows[1].textContent).toMatch(/–.*Zillsh/);
  expect(document.querySelector("[data-pager]")!.textContent).toContain("1–25 of 60");
});

test("the instance and kind filters ask the API through the URL", async () => {
  render(<ActivityList rows={[row({})]} total={1} searching={false} instances={instances} />);
  fireEvent.change(screen.getByRole("combobox", { name: "Instance" }), { target: { value: "k3x9m2pa" } });
  await waitFor(() =>
    expect(router.replace).toHaveBeenCalledWith("/teams/t1/activity?instanceId=k3x9m2pa", { scroll: false }),
  );
  fireEvent.change(screen.getByRole("combobox", { name: "Kind" }), { target: { value: "repository" } });
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/teams/t1/activity?kind=repository", { scroll: false }));
});

test("an instance's View all opens the list filtered to it", () => {
  search.value = "instanceId=k3x9m2pa";
  render(<ActivityList rows={[row({})]} total={1} searching instances={instances} />);
  expect(screen.getByRole("combobox", { name: "Instance" })).toHaveProperty("value", "k3x9m2pa");
});

test("an empty team and an empty search say so in the list", () => {
  render(<ActivityList rows={[]} total={0} searching={false} instances={[]} />);
  expect(screen.getByText("Nothing has happened in this team yet.").closest('[data-list="primary"]')).not.toBeNull();
  cleanup();
  render(<ActivityList rows={[]} total={0} searching instances={[]} />);
  expect(screen.getByText("No activity matches the search.")).toBeDefined();
});
