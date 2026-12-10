import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { AdminPasswordDialog } from "./admin-password-dialog";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("shows the admin login once, with copy buttons, and says it won't be shown again", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const onContinue = vi.fn();
  render(<AdminPasswordDialog instanceName="shop" password="s3cret-Pa55word" onContinue={onContinue} />);

  const dialog = screen.getByRole("alertdialog", { name: "Admin login for shop" });
  expect(dialog.textContent).toContain("This is the only time it is shown");
  expect(screen.getByRole("textbox", { name: "Login" })).toHaveProperty("value", "admin");
  expect(screen.getByRole("textbox", { name: "Password" })).toHaveProperty("value", "s3cret-Pa55word");

  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy Password" })));
  expect(writeText).toHaveBeenCalledWith("s3cret-Pa55word");
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy Login" })));
  expect(writeText).toHaveBeenLastCalledWith("admin");

  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(onContinue).toHaveBeenCalled();
});

test("without a password it stays closed", () => {
  render(<AdminPasswordDialog instanceName="shop" password={null} onContinue={vi.fn()} />);
  expect(screen.queryByRole("alertdialog")).toBeNull();
});
