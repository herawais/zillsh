"use client";

import { Chunk, MergeView, getChunks } from "@codemirror/merge";
import { EditorState, Text } from "@codemirror/state";
import { EditorView, GutterMarker, gutter, lineNumbers } from "@codemirror/view";
import { useEffect, useRef } from "react";
import { kitEditorTheme, languageOf, type CodeLanguage } from "./code-theme";

/**
 * A text as the diff shows it: ending with a line break, so a line added at the
 * end is a line of its own rather than a change of the last one.
 */
const shown = (text: string) => (text === "" || text.endsWith("\n") ? text : `${text}\n`);

/** How many lines a diff adds and removes; a changed line counts once on each side. */
export function diffSummary(before: string, after: string): { added: number; removed: number } {
  const a = Text.of(shown(before).split("\n"));
  const b = Text.of(shown(after).split("\n"));
  let added = 0;
  let removed = 0;
  for (const chunk of Chunk.build(a, b)) {
    if (chunk.toA > chunk.fromA) removed += a.lineAt(chunk.endA).number - a.lineAt(chunk.fromA).number + 1;
    if (chunk.toB > chunk.fromB) added += b.lineAt(chunk.endB).number - b.lineAt(chunk.fromB).number + 1;
  }
  return { added, removed };
}

/** "2 lines added, 1 removed", "1 line removed", "No changes". */
export function describeDiff({ added, removed }: { added: number; removed: number }): string {
  const lines = (count: number) => `${count} ${count === 1 ? "line" : "lines"}`;
  if (added && removed) return `${lines(added)} added, ${removed} removed`;
  if (added) return `${lines(added)} added`;
  if (removed) return `${lines(removed)} removed`;
  return "No changes";
}

/**
 * Two texts side by side, read-only, with their unchanged lines aligned: the
 * one before on the left, its lines that go marked "−" in red; the one after on
 * the right, its new lines marked "+" in green. The header names both sides and
 * says how many lines changed. It takes the width it is given: at full width in
 * a page, as a FormSection with `wide` gives it.
 */
export function DiffView({
  before,
  after,
  beforeLabel,
  afterLabel,
  language,
  label = "Changes",
}: {
  before: string;
  after: string;
  beforeLabel: string;
  afterLabel: string;
  language: CodeLanguage;
  /** The group's accessible name. */
  label?: string;
}) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const side = (name: "a" | "b", sideLabel: string) => [
      EditorState.readOnly.of(true),
      EditorView.contentAttributes.of({ "aria-label": sideLabel }),
      lineNumbers(),
      signs(name),
      EditorView.lineWrapping,
      languageOf(language),
      kitEditorTheme,
      diffTheme,
    ];
    const merge = new MergeView({
      parent: host.current!,
      a: { doc: shown(before), extensions: side("a", beforeLabel) },
      b: { doc: shown(after), extensions: side("b", afterLabel) },
      gutter: true,
      highlightChanges: true,
    });
    return () => merge.destroy();
  }, [before, after, beforeLabel, afterLabel, language]);

  const summary = describeDiff(diffSummary(before, after));

  return (
    <div role="group" aria-label={label} data-diff-view className="min-w-0 overflow-hidden rounded-lg border border-input bg-card dark:bg-input/30">
      <div className="grid grid-cols-2 border-b bg-rail text-xs font-medium text-muted-foreground">
        <div className="flex min-w-0 items-center gap-1.5 px-3 py-2">
          <span aria-hidden className="font-mono font-semibold text-status-critical-text">
            −
          </span>
          <span className="truncate">{beforeLabel}</span>
        </div>
        <div className="flex min-w-0 items-center gap-1.5 border-l px-3 py-2">
          <span aria-hidden className="font-mono font-semibold text-status-good-text">
            +
          </span>
          <span className="truncate">{afterLabel}</span>
          <span data-diff-summary className="ml-auto shrink-0 tabular-nums">
            {summary}
          </span>
        </div>
      </div>
      <div ref={host} />
    </div>
  );
}

class Sign extends GutterMarker {
  constructor(readonly text: string) {
    super();
  }
  eq(other: GutterMarker) {
    return other instanceof Sign && other.text === this.text;
  }
  toDOM() {
    return document.createTextNode(this.text);
  }
}

const minus = new Sign("−");
const plus = new Sign("+");

/** "−" beside the left side's changed lines and "+" beside the right side's: the change in words, not only in color. */
function signs(side: "a" | "b") {
  const sign = side === "a" ? minus : plus;
  return gutter({
    class: "cm-diffSigns",
    initialSpacer: () => sign,
    lineMarker(view, line) {
      for (const chunk of getChunks(view.state)?.chunks ?? []) {
        const [from, to, end] = side === "a" ? [chunk.fromA, chunk.toA, chunk.endA] : [chunk.fromB, chunk.toB, chunk.endB];
        if (to > from && line.from >= from && line.from <= end) return sign;
      }
      return null;
    },
    lineMarkerChange: (update) => getChunks(update.startState)?.chunks !== getChunks(update.state)?.chunks,
  });
}

const diffTheme = EditorView.theme({
  ".cm-gutters": { backgroundColor: "transparent" },
  "&.cm-merge-a .cm-changedLine": { backgroundColor: "var(--status-critical-surface)" },
  "&.cm-merge-b .cm-changedLine": { backgroundColor: "var(--status-good-surface)" },
  "&.cm-merge-a .cm-changedText": {
    background: "color-mix(in oklab, var(--status-critical) 22%, transparent)",
    borderRadius: "2px",
  },
  "&.cm-merge-b .cm-changedText": {
    background: "color-mix(in oklab, var(--status-good) 22%, transparent)",
    borderRadius: "2px",
  },
  "&.cm-merge-a .cm-changedLineGutter": { background: "var(--status-critical)" },
  "&.cm-merge-b .cm-changedLineGutter": { background: "var(--status-good)" },
  ".cm-diffSigns .cm-gutterElement": { padding: "0 4px", fontWeight: "700" },
  "&.cm-merge-a .cm-diffSigns": { color: "var(--status-critical-text)" },
  "&.cm-merge-b .cm-diffSigns": { color: "var(--status-good-text)" },
  "&.cm-merge-b": { borderLeft: "1px solid var(--border)" },
});
