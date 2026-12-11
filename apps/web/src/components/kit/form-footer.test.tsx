import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { FormFooter } from "./form-footer";

afterEach(cleanup);

function Form({ dirty, saving = false, onSubmit = vi.fn(), onCancel = vi.fn() }: {
  dirty: boolean;
  saving?: boolean;
  onSubmit?: () => void;
  onCancel?: () => void;
}) {
  return (
    <form
      method="post"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <input aria-label="Name" />
      <FormFooter dirty={dirty} saving={saving} onCancel={onCancel} />
    </form>
  );
}

const ctrlS = (init: KeyboardEventInit = { ctrlKey: true }) =>
  act(async () => fireEvent.keyDown(document, { key: "s", ...init }));

test("FormFooter disables Save until dirty and saves on Ctrl+S", async () => {
  const onSubmit = vi.fn();
  const onCancel = vi.fn();
  const { rerender } = render(<Form dirty={false} onSubmit={onSubmit} onCancel={onCancel} />);

  const save = screen.getByRole("button", { name: "Save" });
  expect(save).toHaveProperty("disabled", true);
  expect(save.getAttribute("type")).toBe("submit");
  expect(screen.queryByText("Unsaved changes")).toBeNull();
  await ctrlS();
  expect(onSubmit).not.toHaveBeenCalled();

  rerender(<Form dirty onSubmit={onSubmit} onCancel={onCancel} />);
  expect(screen.getByRole("button", { name: "Save" })).toHaveProperty("disabled", false);
  expect(screen.getByText("Unsaved changes")).toBeDefined();

  // Cancel comes before Save, and is a plain button.
  const buttons = screen.getAllByRole("button").map((button) => button.textContent);
  expect(buttons).toEqual(["Cancel", "Save"]);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(onCancel).toHaveBeenCalledOnce();
  expect(onSubmit).not.toHaveBeenCalled();

  await ctrlS();
  expect(onSubmit).toHaveBeenCalledOnce();
  await ctrlS({ metaKey: true }); // ⌘S on a Mac
  expect(onSubmit).toHaveBeenCalledTimes(2);
});

test("FormFooter with requireChanges off submits from the start, without Unsaved changes", async () => {
  const onSubmit = vi.fn();
  render(
    <form
      method="post"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <FormFooter dirty={false} saving={false} onCancel={vi.fn()} requireChanges={false} submitLabel="Join" />
    </form>,
  );
  expect(screen.getByRole("button", { name: "Join" })).toHaveProperty("disabled", false);
  expect(screen.queryByText("Unsaved changes")).toBeNull();
  await ctrlS();
  expect(onSubmit).toHaveBeenCalledOnce();
});

test("FormFooter does not save twice while saving", async () => {
  const onSubmit = vi.fn();
  render(<Form dirty saving onSubmit={onSubmit} />);
  expect(screen.getByRole("button", { name: "Saving…" })).toHaveProperty("disabled", true);
  await ctrlS();
  expect(onSubmit).not.toHaveBeenCalled();
});

test("FormFooter is a 44px band across the content, sticky while the form has changes, with its buttons at the right", () => {
  const { rerender } = render(<Form dirty={false} />);
  let footer = document.querySelector("[data-form-footer]")!;
  expect(footer.classList.contains("sticky")).toBe(false);
  rerender(<Form dirty />);
  footer = document.querySelector("[data-form-footer]")!;
  expect([...footer.classList]).toEqual(
    expect.arrayContaining(["sticky", "bottom-0", "min-h-11", "border-t", "-mx-(--inset)", "px-(--inset)", "justify-end"]),
  );
  // No box: a band.
  expect([...footer.classList].filter((name) => /rounded|shadow/.test(name))).toEqual([]);
  expect([...footer.classList].filter((name) => name.includes("max-w"))).toEqual([]);
  // "Unsaved changes" first, growing to push Cancel and Save to the right edge.
  const [status, ...buttons] = [...footer.children];
  expect(status.textContent).toBe("Unsaved changes");
  expect(status.classList.contains("grow")).toBe(true);
  expect(buttons.map((button) => button.textContent)).toEqual(["Cancel", "Save"]);
});

test("FormFooter names its Cancel and submit as asked; without the shortcut, ⌘S submits nothing", async () => {
  const onSubmit = vi.fn();
  const onCancel = vi.fn();
  render(
    <form
      method="post"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <FormFooter dirty saving={false} onCancel={onCancel} cancelLabel="Back" submitLabel="Apply and restart" shortcut={false} />
    </form>,
  );
  expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Back", "Apply and restart"]);
  await ctrlS();
  await ctrlS({ metaKey: true });
  expect(onSubmit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(onCancel).toHaveBeenCalledOnce();
});

test("FormFooter with onlyWhenDirty shows once the form has changes or while it saves", async () => {
  const onSubmit = vi.fn();
  const footer = (dirty: boolean, saving = false) => (
    <form
      method="post"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <input aria-label="Name" />
      <FormFooter dirty={dirty} saving={saving} onCancel={vi.fn()} onlyWhenDirty />
    </form>
  );
  const { container, rerender } = render(footer(false));
  expect(screen.queryByRole("button")).toBeNull();
  expect(container.querySelector("[data-form-footer]")).toBeNull();
  // Hidden, ⌘S in its form neither submits nor opens the browser's "Save page as".
  screen.getByRole("textbox", { name: "Name" }).focus();
  const keystroke = new KeyboardEvent("keydown", { key: "s", metaKey: true, bubbles: true, cancelable: true });
  await act(async () => document.activeElement!.dispatchEvent(keystroke));
  expect(keystroke.defaultPrevented).toBe(true);
  expect(onSubmit).not.toHaveBeenCalled();

  rerender(footer(true));
  expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Cancel", "Save"]);
  expect(screen.getByText("Unsaved changes")).toBeDefined();
  await ctrlS();
  expect(onSubmit).toHaveBeenCalledOnce();

  rerender(footer(false, true));
  expect(screen.getByRole("button", { name: "Saving…" })).toHaveProperty("disabled", true);
});
