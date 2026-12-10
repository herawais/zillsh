import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { UpdatesList, type UpdateRow } from "./updates-list";

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn() }),
  usePathname: () => "/teams/t1/instances/k3x9m2pa/updates",
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const row = (fields: Partial<UpdateRow>): UpdateRow => ({
  id: "u1",
  href: "/teams/t1/instances/k3x9m2pa/updates/u1",
  commit: "a1b2c3d",
  text: "Add the sale report",
  trigger: "push",
  upgrade: "None",
  status: "success",
  queued: "2 h ago",
  took: "1 min 10 s",
  ...fields,
});

test("the columns of the Builds design, renamed: Commit, Trigger, Upgrade, Status, Queued, Took", () => {
  render(
    <UpdatesList
      updates={[
        row({}),
        row({ id: "u2", commit: undefined, text: "3 repositories", trigger: "manual", upgrade: "All modules", status: "running", took: null }),
      ]}
      total={2}
      searching={false}
    />,
  );
  const list = document.querySelector("[data-list=primary]") as HTMLElement;
  expect(within(list).getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
    "Commit",
    "Trigger",
    "Upgrade",
    "Status",
    "Queued",
    "Took",
  ]);
  const [first, second] = within(list).getAllByRole("row").slice(1);
  expect(within(first).getAllByRole("cell").map((cell) => cell.textContent)).toEqual([
    "a1b2c3dAdd the sale report",
    "Push",
    "None",
    "Succeeded",
    "2 h ago",
    "1 min 10 s",
  ]);
  expect(within(first).getByRole("link").getAttribute("href")).toBe("/teams/t1/instances/k3x9m2pa/updates/u1");
  expect(within(second).getAllByRole("cell").map((cell) => cell.textContent)).toEqual([
    "3 repositories",
    "Update now",
    "All modules",
    "Updating",
    "2 h ago",
    "–",
  ]);

  const toolbar = document.querySelector("[data-list-toolbar]") as HTMLElement;
  expect(within(toolbar).getByRole("searchbox", { name: "Search updates" })).toBeDefined();
  expect(within(toolbar).getByRole("combobox", { name: "Status" })).toBeDefined();
  expect(within(toolbar).getByRole("combobox", { name: "Trigger" })).toBeDefined();
});

test("empty, and empty for a search", () => {
  render(<UpdatesList updates={[]} total={0} searching={false} />);
  expect(screen.getByText("No updates yet.")).toBeDefined();
  cleanup();
  render(<UpdatesList updates={[]} total={0} searching />);
  expect(screen.getByText("No updates match the search.")).toBeDefined();
});
