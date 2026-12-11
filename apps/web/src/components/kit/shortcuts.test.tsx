import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { goToPath, SEQUENCE_MS, shortcutOf, ShortcutsDialog, useShortcuts } from "./shortcuts";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

/** An element of `html`, put in the page, with `selector`: where a key press comes from. */
function inside(html: string, selector: string) {
  const host = document.createElement("div");
  host.innerHTML = html;
  document.body.append(host);
  return host.querySelector(selector)!;
}

const press = (key: string, target: EventTarget | null, mods: Partial<KeyboardEventInit> = {}) =>
  shortcutOf(
    { key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, repeat: false, isComposing: false, defaultPrevented: false, target, ...mods },
    false,
  );
const after = (key: string, target: EventTarget | null) =>
  shortcutOf(
    { key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, repeat: false, isComposing: false, defaultPrevented: false, target },
    true,
  );

test("G then O, I, S, A or T goes to the team's Overview, Instances, Servers, Activity or Settings", () => {
  const page = inside("<button>Open</button>", "button");
  expect(press("g", page)).toEqual({ kind: "then" });
  expect(["o", "i", "s", "a", "t"].map((key) => after(key, page))).toEqual([
    { kind: "go", to: "overview" },
    { kind: "go", to: "instances" },
    { kind: "go", to: "servers" },
    { kind: "go", to: "activity" },
    { kind: "go", to: "settings" },
  ]);
  // Another key ends the sequence and does nothing.
  expect(after("x", page)).toBeUndefined();
  expect(["overview", "instances", "servers", "activity", "settings"].map((to) => goToPath("t1", to as never))).toEqual([
    "/teams/t1",
    "/teams/t1/instances",
    "/teams/t1/servers",
    "/teams/t1/activity",
    "/teams/t1/settings/general",
  ]);
});

test("a letter is the page's action with that shortcut (C); ? shows them all; modifiers and held keys do nothing", () => {
  const page = document.body;
  expect(press("c", page)).toEqual({ kind: "action", key: "C" });
  expect(press("?", page, { shiftKey: true })).toEqual({ kind: "help" });
  expect(press("c", page, { ctrlKey: true })).toBeUndefined();
  expect(press("c", page, { metaKey: true })).toBeUndefined();
  expect(press("g", page, { altKey: true })).toBeUndefined();
  expect(press("C", page, { shiftKey: true })).toBeUndefined();
  expect(press("c", page, { repeat: true })).toBeUndefined();
  expect(press("1", page)).toBeUndefined();
  expect(press("c", page, { isComposing: true })).toBeUndefined();
});

test("no single-key shortcut fires while typing: in a field, the web shell, a code editor, a dialog or a menu", () => {
  const places = [
    inside('<input aria-label="Name">', "input"),
    inside("<textarea></textarea>", "textarea"),
    inside("<select><option>a</option></select>", "select"),
    inside('<div contenteditable="true">text</div>', "div"),
    inside('<div class="xterm"><textarea class="xterm-helper-textarea"></textarea></div>', "textarea"),
    inside('<div class="cm-editor"><div class="cm-content" contenteditable="true"></div></div>', ".cm-content"),
    inside('<div role="dialog"><button>Cancel</button></div>', "button"),
    inside('<div role="menu"><div role="menuitem" tabindex="0">Restart</div></div>', '[role="menuitem"]'),
  ];
  for (const place of places) {
    expect(press("g", place)).toBeUndefined();
    expect(after("i", place)).toBeUndefined();
    expect(press("c", place)).toBeUndefined();
    expect(press("?", place, { shiftKey: true })).toBeUndefined();
  }
});

test("⌘K opens the command menu from anywhere; Ctrl+K too, except in the web shell or a code editor", () => {
  const field = inside('<input aria-label="Name">', "input");
  const shell = inside('<div class="xterm"><textarea></textarea></div>', "textarea");
  const editor = inside('<div class="cm-editor"><div class="cm-content" contenteditable="true"></div></div>', ".cm-content");
  for (const target of [document.body, field, shell, editor]) expect(press("k", target, { metaKey: true })).toEqual({ kind: "menu" });
  expect(press("k", document.body, { ctrlKey: true })).toEqual({ kind: "menu" });
  expect(press("k", field, { ctrlKey: true })).toEqual({ kind: "menu" });
  expect(press("k", shell, { ctrlKey: true })).toBeUndefined();
  expect(press("k", editor, { ctrlKey: true })).toBeUndefined();
  // Not over another dialog or a menu; inside the command menu it closes it.
  expect(press("k", inside('<div role="dialog"><input></div>', "input"), { metaKey: true })).toBeUndefined();
  expect(press("k", inside('<div role="menu"><div role="menuitem"></div></div>', '[role="menuitem"]'), { metaKey: true })).toBeUndefined();
  expect(press("k", inside('<div role="dialog" data-command-menu><input></div>', "input"), { metaKey: true })).toEqual({
    kind: "menu",
  });
  expect(press("k", document.body, { metaKey: true, shiftKey: true })).toBeUndefined();
});

function Listener(handlers: Parameters<typeof useShortcuts>[0]) {
  useShortcuts(handlers);
  return (
    <>
      <input aria-label="Name" />
      <div className="xterm">
        <textarea aria-label="Terminal input" />
      </div>
    </>
  );
}

function renderListener(acts = true) {
  const handlers = { menu: vi.fn(), go: vi.fn(() => acts), action: vi.fn(() => acts), help: vi.fn() };
  render(<Listener {...handlers} />);
  return handlers;
}

const key = (target: Element | Document, init: KeyboardEventInit) => {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  act(() => void target.dispatchEvent(event));
  return event;
};

test("the listener: G then I within a second, C, ?, and ⌘K or Ctrl+K; the key's default is kept when nothing acts", () => {
  vi.useFakeTimers();
  const handlers = renderListener();

  expect(key(document.body, { key: "g" }).defaultPrevented).toBe(false);
  expect(key(document.body, { key: "Shift" }).defaultPrevented).toBe(false); // a modifier alone keeps the sequence
  expect(key(document.body, { key: "i" }).defaultPrevented).toBe(true);
  expect(handlers.go).toHaveBeenCalledWith("instances");

  // Too late: the second key is a key of its own.
  key(document.body, { key: "g" });
  act(() => vi.advanceTimersByTime(SEQUENCE_MS + 1));
  key(document.body, { key: "i" });
  expect(handlers.go).toHaveBeenCalledTimes(1);
  expect(handlers.action).toHaveBeenLastCalledWith("I");

  expect(key(document.body, { key: "c" }).defaultPrevented).toBe(true);
  expect(handlers.action).toHaveBeenLastCalledWith("C");
  key(document.body, { key: "?", shiftKey: true });
  expect(handlers.help).toHaveBeenCalledTimes(1);

  // ⌘K from a field, before the field sees it.
  const field = screen.getByRole("textbox", { name: "Name" });
  const onFieldKey = vi.fn();
  field.addEventListener("keydown", onFieldKey);
  expect(key(field, { key: "k", metaKey: true }).defaultPrevented).toBe(true);
  expect(handlers.menu).toHaveBeenCalledTimes(1);
  expect(onFieldKey).not.toHaveBeenCalled();
  // Typing in the field is the field's.
  key(field, { key: "g" });
  key(field, { key: "i" });
  key(field, { key: "c" });
  expect(handlers.go).toHaveBeenCalledTimes(1);
  expect(handlers.action).toHaveBeenCalledTimes(2);

  // Ctrl+K in the web shell is the shell's.
  const terminal = screen.getByRole("textbox", { name: "Terminal input" });
  const ctrlK = key(terminal, { key: "k", ctrlKey: true });
  expect(ctrlK.defaultPrevented).toBe(false);
  expect(handlers.menu).toHaveBeenCalledTimes(1);
});

test("a letter with no action on the page keeps its default", () => {
  const handlers = renderListener(false);
  expect(key(document.body, { key: "c" }).defaultPrevented).toBe(false);
  expect(handlers.action).toHaveBeenCalledWith("C");
});

test("the ? dialog lists every shortcut with its keys", async () => {
  const onOpenChange = vi.fn();
  render(<ShortcutsDialog open onOpenChange={onOpenChange} />);
  const dialog = await screen.findByRole("dialog", { name: "Keyboard shortcuts" });
  const rows = [...dialog.querySelectorAll("dl > div")].map((row) => row.textContent);
  expect(rows).toEqual([
    "Open the command menu⌘KorCtrlK",
    "Go to OverviewGthenO",
    "Go to InstancesGthenI",
    "Go to ServersGthenS",
    "Go to ActivityGthenA",
    "Go to SettingsGthenT",
    "Collapse or expand the sidebar[",
    "Show keyboard shortcuts?",
    "Create: New instance, or Add serverC",
    "Search the list/",
  ]);
  expect(within(dialog).getAllByRole("region").map((group) => group.getAttribute("aria-label"))).toEqual([
    "Anywhere",
    "On a list",
  ]);
  // Keys are Tag-size hints.
  expect(dialog.querySelector("kbd")!.className).toEqual(expect.stringContaining("text-tag"));
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Close" })));
  expect(onOpenChange).toHaveBeenCalledWith(false, expect.anything());
});
