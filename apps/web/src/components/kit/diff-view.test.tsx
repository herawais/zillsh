import { EditorView } from "@codemirror/view";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, expect, test } from "vitest";
import { DiffView, describeDiff, diffSummary } from "./diff-view";

// jsdom lays nothing out; CodeMirror measures text ranges.
beforeAll(() => {
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) };
  Range.prototype.getBoundingClientRect = () => rect as DOMRect;
  Range.prototype.getClientRects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
});

afterEach(cleanup);

const live = "; Two workers\nworkers = 2\nlimit_time_cpu = 60";
const edit = "; Two workers\nworkers = 4\nlimit_time_cpu = 60\nlog_level = warn";

function side(name: string) {
  return EditorView.findFromDOM(screen.getByRole("textbox", { name }))!;
}

/** The signs beside the lines; the gutter's hidden spacer, which sets its width, aside. */
const signed = (view: EditorView) =>
  [...view.dom.querySelectorAll<HTMLElement>(".cm-diffSigns .cm-gutterElement")]
    .filter((element) => element.style.visibility !== "hidden")
    .map((element) => element.textContent)
    .filter(Boolean);

test("the live text on the left, the edit on the right, both read-only", () => {
  render(<DiffView before={live} after={edit} beforeLabel="Live file" afterLabel="Your edit" language="ini" />);
  // Each ends with a line break, so a line added at the end is a line of its own.
  expect(side("Live file").state.doc.toString()).toBe(`${live}\n`);
  expect(side("Your edit").state.doc.toString()).toBe(`${edit}\n`);
  expect(side("Live file").state.readOnly).toBe(true);
  expect(side("Your edit").state.readOnly).toBe(true);
  const group = screen.getByRole("group", { name: "Changes" });
  expect(within(group).getByText("Live file")).toBeDefined();
  expect(within(group).getByText("Your edit")).toBeDefined();
});

test("changed lines are marked in words: − on the left, + on the right, and counted in the header", () => {
  render(<DiffView before={live} after={edit} beforeLabel="Live file" afterLabel="Your edit" language="ini" />);
  const left = side("Live file");
  const right = side("Your edit");
  expect(left.contentDOM.querySelectorAll(".cm-changedLine")).toHaveLength(1);
  expect(left.contentDOM.querySelector(".cm-changedLine")?.textContent).toBe("workers = 2");
  expect([...right.contentDOM.querySelectorAll(".cm-changedLine")].map((line) => line.textContent)).toEqual([
    "workers = 4",
    "log_level = warn",
  ]);
  expect(signed(left).filter((text) => text === "−")).toHaveLength(1);
  expect(signed(right).filter((text) => text === "+")).toHaveLength(2);
  expect(screen.getByText("2 lines added, 1 removed")).toBeDefined();
});

test("it works for requirements.txt, and from an empty file", () => {
  render(<DiffView before="" after={"tabulate==0.9.0\n"} beforeLabel="Live file" afterLabel="Your edit" language="requirements" />);
  expect(side("Live file").state.doc.toString()).toBe("");
  expect(side("Your edit").state.doc.toString()).toBe("tabulate==0.9.0\n");
  expect(screen.getByText(/added/)).toBeDefined();
});

test("the same text on both sides reads No changes", () => {
  render(<DiffView before={live} after={live} beforeLabel="Current file" afterLabel="This version" language="ini" />);
  expect(screen.getByText("No changes")).toBeDefined();
  expect(side("Current file").contentDOM.querySelectorAll(".cm-changedLine")).toHaveLength(0);
});

test("the summary counts lines added and removed", () => {
  expect(diffSummary(live, edit)).toEqual({ added: 2, removed: 1 });
  expect(diffSummary(live, live)).toEqual({ added: 0, removed: 0 });
  expect(diffSummary("a\nb\nc", "a\nc")).toEqual({ added: 0, removed: 1 });
  expect(describeDiff({ added: 1, removed: 0 })).toBe("1 line added");
  expect(describeDiff({ added: 0, removed: 3 })).toBe("3 lines removed");
  expect(describeDiff({ added: 2, removed: 1 })).toBe("2 lines added, 1 removed");
  expect(describeDiff({ added: 0, removed: 0 })).toBe("No changes");
});
