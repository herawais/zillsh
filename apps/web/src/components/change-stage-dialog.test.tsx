import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { ChangeStageDialog } from "./change-stage-dialog";

const { patch, refresh } = vi.hoisted(() => ({ patch: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { PATCH: patch } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const props = { teamId: "t1", projectId: "p1", branch: "main" } as const;
const options = () => screen.getAllByRole("option").map((option) => option.textContent);

async function open() {
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Change stage…" })));
}

test("an admin may pick staging for a development branch, without typing its name", async () => {
  patch.mockResolvedValue({ data: {}, response: { ok: true, status: 200 } });
  const changed = vi.fn();
  render(<ChangeStageDialog {...props} stage="development" role="admin" trigger="Change stage…" onChanged={changed} />);
  await open();

  expect(options()).toEqual(["Staging"]);
  expect(screen.queryByLabelText(/to confirm/)).toBeNull();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Change stage" })));

  expect(patch).toHaveBeenCalledWith("/teams/{teamId}/projects/{projectId}/branches/{branch}", {
    params: { path: { teamId: "t1", projectId: "p1", branch: "main" } },
    body: { stage: "staging" },
  });
  await vi.waitFor(() => expect(changed).toHaveBeenCalledWith("main is now staging. It applies from its next build."));
  expect(refresh).toHaveBeenCalled();
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

test("making a branch production asks for its typed name first, and shows the API's refusal", async () => {
  patch.mockResolvedValue({
    error: { message: "This project already has a production branch" },
    response: { ok: false, status: 409 },
  });
  render(<ChangeStageDialog {...props} stage="development" role="owner" trigger="Change stage…" />);
  await open();

  expect(options()).toEqual(["Production", "Staging"]);
  const confirm = screen.getByRole("button", { name: "Change stage" });
  expect(confirm).toHaveProperty("disabled", true);
  fireEvent.change(screen.getByLabelText(/to confirm/), { target: { value: "main" } });
  expect(confirm).toHaveProperty("disabled", false);

  // Picking staging instead needs no name, and clears the one typed.
  fireEvent.change(screen.getByLabelText("Stage"), { target: { value: "staging" } });
  expect(screen.queryByLabelText(/to confirm/)).toBeNull();
  fireEvent.change(screen.getByLabelText("Stage"), { target: { value: "production" } });
  expect(screen.getByLabelText(/to confirm/)).toHaveProperty("value", "");

  fireEvent.change(screen.getByLabelText(/to confirm/), { target: { value: "main" } });
  await act(async () => fireEvent.click(confirm));
  expect((await screen.findByRole("alert")).textContent).toBe("This project already has a production branch");
  expect(screen.getByRole("alertdialog")).toBeDefined();
});

test("leaving production asks for the name whatever the new stage is", async () => {
  render(<ChangeStageDialog {...props} stage="production" role="owner" trigger="Change stage…" />);
  await open();
  expect(options()).toEqual(["Staging", "Development"]);
  expect(screen.getByLabelText(/to confirm/)).toBeDefined();
});
