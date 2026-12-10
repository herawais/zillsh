import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { ConfirmDialog } from "./confirm-dialog";

afterEach(cleanup);

test("ConfirmDialog enables confirm only after the typed name matches", async () => {
  const onConfirm = vi.fn();
  render(
    <ConfirmDialog
      title="Delete Scratch?"
      description="Deletes the team with its memberships and invites."
      confirmLabel="Delete team"
      destructive
      typeToConfirm="Scratch"
      onConfirm={onConfirm}
      trigger="Delete team…"
    />,
  );
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Delete team…" })));

  expect(screen.getByRole("alertdialog", { name: "Delete Scratch?" })).toBeDefined();
  const confirm = screen.getByRole("button", { name: "Delete team" });
  const typed = screen.getByRole("textbox", { name: "Type Scratch to confirm" });
  expect(confirm).toHaveProperty("disabled", true);

  fireEvent.change(typed, { target: { value: "scratch" } });
  expect(confirm).toHaveProperty("disabled", true);
  fireEvent.change(typed, { target: { value: "Scratch" } });
  expect(confirm).toHaveProperty("disabled", false);
  expect(onConfirm).not.toHaveBeenCalled();

  await act(async () => fireEvent.click(confirm));
  expect(onConfirm).toHaveBeenCalledOnce();
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

test("ConfirmDialog shows why the action failed and stays open; Cancel comes first", async () => {
  const onConfirm = vi.fn().mockRejectedValue(new Error("A team needs at least one owner"));
  render(
    <ConfirmDialog
      title="Leave Ops?"
      description="You lose access to its servers and instances."
      confirmLabel="Leave team"
      destructive
      onConfirm={onConfirm}
      trigger="Leave team…"
    />,
  );
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Leave team…" })));
  const dialog = screen.getByRole("alertdialog");
  const buttons = Array.from(dialog.querySelectorAll("button")).map((button) => button.textContent);
  expect(buttons).toEqual(["Cancel", "Leave team"]);
  expect(screen.queryByRole("textbox")).toBeNull();

  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Leave team" })));
  expect(screen.getByRole("alert").textContent).toBe("A team needs at least one owner");
  expect(screen.getByRole("alertdialog")).toBeDefined();
});

test("ConfirmDialog opens without a trigger when controlled, as from a menu item", async () => {
  const onOpenChange = vi.fn();
  render(
    <ConfirmDialog
      title="Delete web-1?"
      description="Zillsh forgets this server."
      confirmLabel="Delete server"
      destructive
      onConfirm={() => {}}
      open
      onOpenChange={onOpenChange}
    />,
  );
  expect(screen.getByRole("alertdialog", { name: "Delete web-1?" })).toBeDefined();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Cancel" })));
  expect(onOpenChange).toHaveBeenCalledWith(false);
});
