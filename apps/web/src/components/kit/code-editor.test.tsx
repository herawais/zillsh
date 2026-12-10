import { EditorView } from "@codemirror/view";
import { act, cleanup, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { CodeEditor, type CodeEditorProps, type CodeProblem } from "./code-editor";

// jsdom lays nothing out; CodeMirror measures text ranges.
beforeAll(() => {
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) };
  Range.prototype.getBoundingClientRect = () => rect as DOMRect;
  Range.prototype.getClientRects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
});

afterEach(cleanup);

const managed = "; Managed by Zillsh\n[options]\ndb_name = zill_k3x9m2pa\nworkers = 0";

/** The editor, controlled like a page holds it; returns the latest text it reported. */
function renderEditor(props: Partial<CodeEditorProps> = {}) {
  const changes = vi.fn();
  function Host() {
    const [text, setText] = useState(props.value ?? "workers = 2\nlimit_time_cpu = 60");
    return (
      <CodeEditor
        language="ini"
        aria-label="odoo.conf"
        {...props}
        value={text}
        onChange={(next) => {
          changes(next);
          setText(next);
        }}
      />
    );
  }
  render(<Host />);
  const content = screen.getByRole("textbox", { name: "odoo.conf" });
  const view = EditorView.findFromDOM(content)!;
  return { view, changes, content };
}

/** Types as a user does: a change marked as input, at `from` (to `to`). */
function type(view: EditorView, from: number, insert: string, to = from) {
  act(() => {
    view.dispatch({ changes: { from, to, insert }, userEvent: "input.type" });
  });
}

const lines = (view: EditorView) => [...view.contentDOM.querySelectorAll(".cm-line")].map((line) => line.textContent);

test("the locked lines come first, greyed, with a lock in place of their numbers; the own lines are numbered from 1", () => {
  const { view } = renderEditor({ locked: managed, lockedReason: "Zillsh sets this line." });
  expect(view.state.doc.toString()).toBe(`${managed}\nworkers = 2\nlimit_time_cpu = 60`);
  expect(view.contentDOM.querySelectorAll(".cm-lockedLine")).toHaveLength(4);
  const gutter = [...view.dom.querySelectorAll(".cm-lineNumbers .cm-gutterElement")].filter((element) => element.textContent || element.querySelector(".cm-lockMark"));
  const locks = view.dom.querySelectorAll(".cm-lineNumbers .cm-lockMark");
  expect(locks).toHaveLength(4);
  expect(locks[0].getAttribute("title")).toBe("Zillsh sets this line.");
  expect(gutter.map((element) => element.textContent).filter(Boolean)).toEqual(expect.arrayContaining(["1", "2"]));
});

test("typing over, deleting or joining a locked line changes nothing and shows why", () => {
  const { view, changes } = renderEditor({ locked: managed, lockedReason: "Zillsh sets this line." });
  const before = view.state.doc.toString();
  type(view, 5, "x"); // inside the first locked line
  type(view, 10, "", 20); // a deletion inside them
  const ownStart = managed.length + 1;
  type(view, ownStart - 1, "", ownStart); // Backspace at the start of the own lines: joins them to a locked line
  type(view, 0, "y"); // before everything
  expect(view.state.doc.toString()).toBe(before);
  expect(changes).not.toHaveBeenCalled();
  const tip = view.dom.querySelector(".cm-tooltip[role=tooltip]");
  expect(tip?.textContent).toContain("Zillsh sets this line.");
});

test("the own lines take edits, from their very first character", () => {
  const { view, changes } = renderEditor({ locked: managed });
  const ownStart = managed.length + 1;
  type(view, ownStart, "; Two workers\n");
  expect(changes).toHaveBeenLastCalledWith("; Two workers\nworkers = 2\nlimit_time_cpu = 60");
  expect(lines(view).slice(0, 4)).toEqual(managed.split("\n"));
});

test("a change reaching from the locked lines into the own ones changes only the own part (select all, then type)", () => {
  const { view, changes } = renderEditor({ locked: managed });
  type(view, 0, "workers = 4", view.state.doc.length);
  expect(changes).toHaveBeenLastCalledWith("workers = 4");
  expect(view.state.doc.toString()).toBe(`${managed}\nworkers = 4`);
});

test("select all, then type, also works while the own lines are empty", () => {
  const { view, changes } = renderEditor({ locked: managed, value: "" });
  type(view, 0, "w", view.state.doc.length);
  type(view, view.state.selection.main.head, "orkers = 2");
  expect(changes).toHaveBeenLastCalledWith("workers = 2");
  expect(view.state.doc.toString()).toBe(`${managed}\nworkers = 2`);
});

test("a keystroke over a selection to the end, which Chrome reports with a line break, types only itself", () => {
  const { view, changes } = renderEditor({ locked: managed, value: "; Two workers\nworkers = 2" });
  const ownStart = managed.length + 1;
  type(view, ownStart, ";\n", view.state.doc.length); // the own lines selected, then ";"
  type(view, view.state.selection.main.head, " Two");
  expect(changes).toHaveBeenLastCalledWith("; Two");
  type(view, 3, "x\n", view.state.doc.length); // from inside the locked lines
  expect(changes).toHaveBeenLastCalledWith("x");
  expect(view.state.selection.main.head).toBe(view.state.doc.length);
  cleanup();

  const plain = renderEditor({ language: "requirements", value: "abc\ndef\nghi" });
  type(plain.view, 7, "x\n", 11);
  expect(plain.changes).toHaveBeenLastCalledWith("abc\ndefx");
  // Enter, and a paste, keep their line breaks.
  act(() => {
    plain.view.dispatch({ changes: { from: 0, to: 8, insert: "a\n" }, userEvent: "input.paste" });
  });
  expect(plain.changes).toHaveBeenLastCalledWith("a\n");
});

test("without locked lines, everything is editable", () => {
  const { view, changes } = renderEditor({ language: "requirements", value: "tabulate==0.9.0" });
  type(view, 0, "requests==2.32.3\n");
  expect(changes).toHaveBeenLastCalledWith("requests==2.32.3\ntabulate==0.9.0");
});

test("the API's problems show on their lines, counted after the locked lines, with their messages under them", () => {
  const problems: CodeProblem[] = [
    { line: 1, message: "workers must be a whole number of 0 or more" },
    { line: null, message: "The file is larger than 64 KB" },
  ];
  const { view, content } = renderEditor({ locked: managed, problems, value: "workers = abc\nlimit_time_cpu = 60" });
  const marked = view.contentDOM.querySelectorAll(".cm-problemLine");
  expect(marked).toHaveLength(1);
  expect(marked[0].textContent).toBe("workers = abc");
  expect(view.contentDOM.querySelector(".cm-problemText")?.textContent).toBe("workers must be a whole number of 0 or more");
  expect(view.dom.querySelectorAll(".cm-problemGutter").length).toBeGreaterThan(0);
  expect(content.getAttribute("aria-invalid")).toBe("true");
});

test("problems follow their line as lines are added above it", () => {
  const { view } = renderEditor({ problems: [{ line: 2, message: "Not a key = value line" }], value: "workers = 2\nbroken" });
  type(view, 0, "; A comment\n");
  expect(view.contentDOM.querySelector(".cm-problemLine")?.textContent).toBe("broken");
});

test("read-only, it can be focused and read but takes no edit", () => {
  const { view, changes, content } = renderEditor({ readOnly: true, locked: managed });
  expect(content.getAttribute("aria-readonly")).toBe("true");
  expect(view.state.readOnly).toBe(true);
  expect(changes).not.toHaveBeenCalled();
});

test("a new text from outside replaces the shown one without reporting a change", () => {
  const changes = vi.fn();
  const { rerender } = render(<CodeEditor language="ini" aria-label="odoo.conf" value="workers = 2" locked={managed} onChange={changes} />);
  rerender(<CodeEditor language="ini" aria-label="odoo.conf" value="workers = 3" locked={`${managed}\nproxy_mode = True`} onChange={changes} />);
  const view = EditorView.findFromDOM(screen.getByRole("textbox", { name: "odoo.conf" }))!;
  expect(view.state.doc.toString()).toBe(`${managed}\nproxy_mode = True\nworkers = 3`);
  expect(view.contentDOM.querySelectorAll(".cm-lockedLine")).toHaveLength(5);
  expect(changes).not.toHaveBeenCalled();
});

test("⌘S or Ctrl+S calls onSaveShortcut", () => {
  const save = vi.fn();
  const { content } = renderEditor({ onSaveShortcut: save });
  act(() => {
    content.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true }));
  });
  expect(save).toHaveBeenCalledTimes(1);
});
