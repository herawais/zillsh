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
  kind: "build.succeeded",
  message: "Build of main on Shop succeeded",
  link: "/teams/t1/projects/p1/builds/b1",
  projectId: "p1",
  branch: "main",
  instanceId: "k3x9m2pa",
  relatedInstanceId: null,
  serverId: null,
  actor: { id: "u1", name: "Ada" },
  createdAt: "2026-12-08T12:00:00Z",
  when: "Dec 8, 2026, 12:00 PM",
  ...fields,
});
const projects = [{ id: "p1", name: "Shop" }];

test("a page of activity: each row links to what it names, with its project, and the pager shows the total", () => {
  render(<ActivityList rows={[row({}), row({ id: "2", link: null, projectId: null, actor: null })]} total={60} searching={false} projects={projects} />);
  expect(screen.getByRole("link", { name: "Build of main on Shop succeeded" }).getAttribute("href")).toBe(
    "/teams/t1/projects/p1/builds/b1",
  );
  const rows = screen.getAllByRole("row").slice(1);
  expect(rows[0].textContent).toMatch(/Shop.*main.*Ada/);
  expect(rows[1].textContent).toMatch(/–.*Zillsh/);
  expect(document.querySelector("[data-pager]")!.textContent).toContain("1–25 of 60");
});

test("the project and kind filters ask the API through the URL", async () => {
  render(<ActivityList rows={[row({})]} total={1} searching={false} projects={projects} />);
  fireEvent.change(screen.getByRole("combobox", { name: "Project" }), { target: { value: "p1" } });
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/teams/t1/activity?projectId=p1", { scroll: false }));
  fireEvent.change(screen.getByRole("combobox", { name: "Kind" }), { target: { value: "backup" } });
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/teams/t1/activity?kind=backup", { scroll: false }));
});

test("an instance's View all shows as a chip, which shows every instance again", async () => {
  search.value = "instanceId=k3x9m2pa&page=2";
  render(<ActivityList rows={[row({})]} total={1} searching projects={projects} instance="main on Shop" />);
  fireEvent.click(screen.getByRole("button", { name: "Only main on Shop: show every instance" }));
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/teams/t1/activity", { scroll: false }));
});

test("an empty team and an empty search say so in the list", () => {
  render(<ActivityList rows={[]} total={0} searching={false} projects={[]} />);
  expect(screen.getByText("Nothing has happened in this team yet.").closest('[data-list="primary"]')).not.toBeNull();
  cleanup();
  render(<ActivityList rows={[]} total={0} searching projects={[]} />);
  expect(screen.getByText("No activity matches the search.")).toBeDefined();
});
