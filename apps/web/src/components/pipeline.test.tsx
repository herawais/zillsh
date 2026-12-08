import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { PipelineBranch } from "@/lib/pipeline";
import { Pipeline } from "./pipeline";

const { patch, router } = vi.hoisted(() => ({ patch: vi.fn(), router: { refresh: vi.fn(), push: vi.fn() } }));
vi.mock("@/lib/api/client", () => ({ api: { PATCH: patch } }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const card = (overrides: Partial<PipelineBranch>): PipelineBranch => ({
  name: "main",
  stage: "development",
  status: "Running",
  href: "/teams/t1/projects/p1/instances/k3x9m2pa",
  commit: { sha: "c52a0f3", message: "Release 2026.12" },
  building: null,
  queued: false,
  outcome: "Deployed 2 d ago · 1m 02s",
  copied: null,
  memory: null,
  lastBackup: null,
  odooUrl: "http://main-acme.zill.test",
  logHref: null,
  ...overrides,
});

const branches = [
  card({ name: "main", stage: "production", memory: "612 MB of 2 GB", lastBackup: "2 h ago" }),
  card({ name: "staging", stage: "staging", copied: "Copied from production 20 min ago" }),
  card({
    name: "feature/invoice",
    status: "Building",
    building: { step: "Install the Python packages of Odoo and the repository" },
    outcome: null,
    odooUrl: null,
    logHref: "/teams/t1/projects/p1/builds/b9",
  }),
  card({ name: "fix/rounding", status: "Failed", outcome: "Failed 1 d ago", odooUrl: null, logHref: "/x" }),
];

const column = (name: string) => screen.getByRole("region", { name });
const cardNames = () => screen.queryAllByRole("article").map((article) => article.getAttribute("aria-label"));

test("one column per stage, Development to Production, each describing what a build does there", () => {
  render(<Pipeline teamId="t1" projectId="p1" branches={branches} role="owner" />);
  expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
    "Development2",
    "Staging1",
    "Production1",
  ]);
  expect(within(column("Development")).getByText("Fresh database with demo data on every build")).toBeDefined();
  expect(within(column("Production")).getByRole("article", { name: "main" })).toBeDefined();
  expect(within(column("Staging")).getByText("Copied from production 20 min ago")).toBeDefined();
  expect(screen.getByText("4 branches")).toBeDefined();
});

test("a card names its branch, links its instance, and shows what is going on", () => {
  render(<Pipeline teamId="t1" projectId="p1" branches={branches} role="owner" />);
  const main = screen.getByRole("article", { name: "main" });
  expect(within(main).getByRole("link", { name: "main" }).getAttribute("href")).toBe(
    "/teams/t1/projects/p1/instances/k3x9m2pa",
  );
  expect(within(main).getByText("Running")).toBeDefined();
  expect(within(main).getByText("c52a0f3")).toBeDefined();
  expect(within(main).getByText("Deployed 2 d ago · 1m 02s")).toBeDefined();
  expect(within(main).getByRole("link", { name: "Open Odoo" }).getAttribute("href")).toBe("http://main-acme.zill.test");
  expect(within(main).getByText("612 MB of 2 GB")).toBeDefined();
  expect(within(main).getByText("2 h ago")).toBeDefined();

  const building = screen.getByRole("article", { name: "feature/invoice" });
  const bar = within(building).getByRole("progressbar", { name: "Building" });
  expect(bar.hasAttribute("aria-valuenow")).toBe(false); // indeterminate: no percentage
  expect(document.getElementById(bar.getAttribute("aria-describedby")!)?.textContent).toBe(
    "Install the Python packages of Odoo and the repository",
  );
  expect(within(building).getByText("Install the Python packages of Odoo and the repository")).toBeDefined();
  expect(within(building).getByRole("link", { name: "View log" }).getAttribute("href")).toBe(
    "/teams/t1/projects/p1/builds/b9",
  );
  expect(within(main).queryByRole("progressbar")).toBeNull();
});

test("search narrows the cards to matching branch names; Status narrows by the pill", () => {
  render(<Pipeline teamId="t1" projectId="p1" branches={branches} role="owner" />);
  const search = screen.getByRole("searchbox", { name: "Search branches" });

  fireEvent.change(search, { target: { value: "FIX" } });
  expect(cardNames()).toEqual(["fix/rounding"]);
  expect(screen.getByText("1 branch")).toBeDefined();
  expect(within(column("Production")).getByText("None match")).toBeDefined();

  fireEvent.change(search, { target: { value: "" } });
  fireEvent.change(screen.getByRole("combobox", { name: "Status" }), { target: { value: "Building" } });
  expect(cardNames()).toEqual(["feature/invoice"]);
});

test("a stage change's notice stays on the pipeline, though the card moves column", async () => {
  patch.mockResolvedValue({ response: { ok: true, status: 200 } });
  const { rerender } = render(<Pipeline teamId="t1" projectId="p1" branches={branches} role="owner" />);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Actions for staging" })));
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Make development" })));
  expect(screen.getByRole("status").textContent).toBe("staging is now development. It applies from its next build.");

  // The refresh brings it back in another column; the notice is still there.
  const moved = branches.map((b) => (b.name === "staging" ? { ...b, stage: "development" as const } : b));
  rerender(<Pipeline teamId="t1" projectId="p1" branches={moved} role="owner" />);
  expect(within(column("Development")).getByRole("article", { name: "staging" })).toBeDefined();
  expect(screen.getByRole("status").textContent).toMatch(/^staging is now development/);
});

test("a project without branches says how to get one", () => {
  render(<Pipeline teamId="t1" projectId="p1" branches={[]} role="developer" />);
  expect(screen.getByText(/^No branches yet\./)).toBeDefined();
  expect(screen.queryByRole("region")).toBeNull();
});

test("developers see the cards without any menu", () => {
  render(<Pipeline teamId="t1" projectId="p1" branches={branches} role="developer" />);
  expect(screen.getAllByRole("article")).toHaveLength(4);
  expect(screen.queryByRole("button", { name: /^Actions for/ })).toBeNull();
});
