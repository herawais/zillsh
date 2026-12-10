"use client";

import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import {
  Annotation,
  Compartment,
  EditorSelection,
  EditorState,
  RangeSetBuilder,
  StateEffect,
  StateField,
  Transaction,
  type Text,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  GutterMarker,
  WidgetType,
  gutterLineClass,
  hoverTooltip,
  keymap,
  lineNumberMarkers,
  lineNumbers,
  showTooltip,
  type DecorationSet,
  type Tooltip,
} from "@codemirror/view";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { kitEditorTheme, languageOf, type CodeLanguage } from "./code-theme";

/** A problem the API found: its line in the editable text (from 1, the locked lines not counted), or null for the whole file. */
export type CodeProblem = { line: number | null; message: string };

export type CodeEditorProps = {
  /** The editable text, without the locked lines. */
  value: string;
  onChange?(text: string): void;
  /** Read once, when the editor mounts. */
  language: CodeLanguage;
  /**
   * Lines shown first, greyed out and read-only, with a lock mark in place of
   * their line numbers: Zillsh's own lines of odoo.conf. The editable lines are
   * numbered from 1 after them.
   */
  locked?: string | null;
  /** Why the locked lines are locked: their tooltip. Read once, when the editor mounts. */
  lockedReason?: string;
  readOnly?: boolean;
  /** Shown on their lines, in red, with their message under the line. */
  problems?: readonly CodeProblem[];
  /** A hint per known key, shown when the pointer rests on it. Read once, when the editor mounts. */
  hints?: Readonly<Record<string, string>>;
  /** ⌘S or Ctrl+S in the editor. Leave it out in a form with a FormFooter, which handles the shortcut. */
  onSaveShortcut?(): void;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  className?: string;
};

const DEFAULT_LOCKED_REASON = "Zillsh manages this line, so it can't be changed here.";

/**
 * A code editor on CodeMirror 6, themed to the kit: line numbers, INI or
 * requirements.txt highlighting, hints on known keys, locked lines first, and
 * the API's problems on their lines. Typing over, deleting or joining a locked
 * line does nothing and says why, in a tooltip at the cursor. Tab leaves the
 * editor, so it never traps the keyboard; read-only, it can still be focused,
 * read and copied.
 *
 * Controlled: `value` is the editable text and `onChange` gets every edit.
 */
export function CodeEditor(props: CodeEditorProps) {
  const {
    value,
    locked,
    readOnly = false,
    problems,
    className,
    "aria-label": ariaLabel,
    "aria-labelledby": labelledBy,
    "aria-describedby": describedBy,
  } = props;
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const latest = useRef(props);
  const [parts] = useState(() => ({ readOnly: new Compartment(), attributes: new Compartment() }));

  useEffect(() => {
    latest.current = props;
  });

  // The editor itself, once.
  useEffect(() => {
    const { language, hints = {}, lockedReason = DEFAULT_LOCKED_REASON } = latest.current;
    const start = lockedText(latest.current.locked);
    const editor = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: docOf(start, latest.current.value),
        extensions: [
          lockedField.init(() => lockedInfo(start)),
          problemsField,
          typedOverEnd,
          protectLocked,
          lockedLook(lockedReason),
          lockTip(lockedReason),
          keyHints(hints, lockedReason),
          lineNumbers({
            formatNumber: (line, state) => {
              const own = line - (state.field(lockedField, false)?.lines ?? 0);
              return own > 0 ? String(own) : "";
            },
          }),
          history(),
          keymap.of([
            {
              key: "Mod-s",
              preventDefault: true,
              run: () => {
                if (!latest.current.onSaveShortcut) return false;
                latest.current.onSaveShortcut();
                return true;
              },
            },
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          EditorView.lineWrapping,
          languageOf(language),
          kitEditorTheme,
          editorTheme,
          parts.readOnly.of(EditorState.readOnly.of(latest.current.readOnly ?? false)),
          parts.attributes.of([]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !update.transactions.some((tr) => tr.annotation(external))) {
              latest.current.onChange?.(ownText(update.state));
            }
          }),
        ],
      }),
    });
    view.current = editor;
    return () => {
      editor.destroy();
      view.current = null;
    };
  }, [parts]);

  // The text and the locked lines, when they change from outside.
  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    const next = lockedText(locked);
    const { end } = editor.state.field(lockedField);
    const shown = end ? editor.state.doc.sliceString(0, end - 1) : null;
    const annotations = [external.of(true), Transaction.addToHistory.of(false)];
    if (shown !== next) {
      editor.dispatch({
        changes: { from: 0, to: editor.state.doc.length, insert: docOf(next, value) },
        effects: setLocked.of(lockedInfo(next)),
        annotations,
        filter: false,
      });
    } else if (ownText(editor.state) !== value) {
      editor.dispatch({ changes: { from: end, to: editor.state.doc.length, insert: value }, annotations, filter: false });
    }
  }, [value, locked]);

  // Again after the locked lines change, which clears the marks with the text they were on.
  useEffect(() => {
    view.current?.dispatch({ effects: setProblems.of(problems ?? []) });
  }, [problems, locked]);

  const invalid = (problems?.length ?? 0) > 0;
  useEffect(() => {
    const attributes: Record<string, string> = {};
    if (ariaLabel) attributes["aria-label"] = ariaLabel;
    if (labelledBy) attributes["aria-labelledby"] = labelledBy;
    if (describedBy) attributes["aria-describedby"] = describedBy;
    if (invalid) attributes["aria-invalid"] = "true";
    view.current?.dispatch({
      effects: [
        parts.readOnly.reconfigure(EditorState.readOnly.of(readOnly)),
        parts.attributes.reconfigure(EditorView.contentAttributes.of(attributes)),
      ],
    });
  }, [parts, readOnly, ariaLabel, labelledBy, describedBy, invalid]);

  return (
    <div
      ref={host}
      data-code-editor
      data-readonly={readOnly || undefined}
      className={cn(
        "min-w-0 overflow-hidden rounded-lg border border-input bg-card transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30",
        readOnly && "bg-muted/50 dark:bg-muted/40",
        invalid && "border-destructive",
        className,
      )}
    />
  );
}

/** The locked lines as the editor holds them: without a final line break, null when there are none. */
function lockedText(locked: string | null | undefined): string | null {
  const text = (locked ?? "").replace(/\n+$/, "");
  return text === "" ? null : text;
}

const docOf = (locked: string | null, text: string) => (locked === null ? text : `${locked}\n${text}`);

/** The locked prefix: its length, with the line break after it, and its number of lines. */
type Locked = { end: number; lines: number };

const lockedInfo = (locked: string | null): Locked =>
  locked === null ? { end: 0, lines: 0 } : { end: locked.length + 1, lines: locked.split("\n").length };

const setLocked = StateEffect.define<Locked>();
const lockedField = StateField.define<Locked>({
  create: () => ({ end: 0, lines: 0 }),
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setLocked)) return effect.value;
    return value;
  },
});

const ownText = (state: EditorState) => state.doc.sliceString(state.field(lockedField).end);

/** On the editor's own changes of its text (from props), which onChange doesn't report. */
const external = Annotation.define<boolean>();
/** A change the locked lines refused, at this position: the lock tooltip shows there. */
const refused = StateEffect.define<number>();
const hideTip = StateEffect.define<null>();

/**
 * Keeps the locked lines as they are: a change inside them is dropped, and one
 * that reaches from them into the editable lines (a select-all, then typing)
 * changes only its editable part.
 */
const protectLocked = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || tr.annotation(external)) return tr;
  const { end } = tr.startState.field(lockedField);
  if (end === 0) return tr;
  const kept: { from: number; to: number; insert: Text }[] = [];
  let touched = false;
  tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    if (fromA >= end) {
      kept.push({ from: fromA, to: toA, insert: inserted });
      return;
    }
    touched = true;
    // What reaches into the own lines, or ends where they start and inserts (select
    // all, then type, while the own lines are empty), applies from their start.
    if (toA > end || (toA === end && inserted.length > 0)) kept.push({ from: end, to: toA, insert: inserted });
  });
  if (!touched) return tr;
  const userEvent = tr.annotation(Transaction.userEvent);
  if (kept.length === 0) return { effects: refused.of(tr.startState.selection.main.head), userEvent };
  const changes = tr.startState.changes(kept);
  return {
    changes,
    selection: EditorSelection.cursor(changes.mapPos(kept[kept.length - 1].to, 1)),
    scrollIntoView: true,
    userEvent,
  };
});

/**
 * Chrome reports a keystroke over a selection that reaches the end of the text as
 * the keystroke plus a line break, which would leave the cursor on a new line.
 * Typing never adds a line break (Enter is an "input" of its own), so it is dropped.
 */
const typedOverEnd = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !tr.isUserEvent("input.type")) return tr;
  const changes: { from: number; to: number; text: string }[] = [];
  tr.changes.iterChanges((from, to, _fromB, _toB, inserted) => changes.push({ from, to, text: inserted.toString() }));
  const [change] = changes;
  if (changes.length !== 1 || change.from === change.to || change.to !== tr.startState.doc.length) return tr;
  const typed = change.text.slice(0, -1);
  if (!change.text.endsWith("\n") || typed.includes("\n")) return tr;
  return {
    changes: { from: change.from, to: change.to, insert: typed },
    selection: EditorSelection.cursor(change.from + typed.length),
    scrollIntoView: true,
    userEvent: tr.annotation(Transaction.userEvent),
  };
});

/** A tooltip's content: an optional title in monospace, then its sentences. */
function tipDom(title: string | null, ...sentences: string[]) {
  const dom = document.createElement("div");
  dom.className = "cm-kitTip";
  dom.setAttribute("role", "tooltip");
  if (title) {
    const strong = document.createElement("strong");
    strong.textContent = title;
    dom.append(strong);
  }
  for (const sentence of sentences) {
    const span = document.createElement("span");
    span.textContent = sentence;
    dom.append(span);
  }
  return dom;
}

/** Shows why, at the cursor, when a change of a locked line is refused; gone at the next move, edit or blur. */
function lockTip(reason: string) {
  return [
    StateField.define<Tooltip | null>({
      create: () => null,
      update(tip, tr) {
        for (const effect of tr.effects) {
          if (effect.is(refused)) {
            return { pos: effect.value, above: true, create: () => ({ dom: tipDom("Locked", reason) }) };
          }
          if (effect.is(hideTip)) return null;
        }
        return tr.docChanged || tr.selection ? null : tip;
      },
      provide: (field) => showTooltip.from(field),
    }),
    EditorView.focusChangeEffect.of((_state, focusing) => (focusing ? null : hideTip.of(null))),
  ];
}

/** A key at the start of a line: `workers = 2`, `; workers = 2` aside. */
const KEY_LINE = /^[ \t]*([A-Za-z_][A-Za-z0-9_.]*)[ \t]*=/;

/** When the pointer rests on a known key: its hint; anywhere on a locked line: why it is locked. */
function keyHints(hints: Readonly<Record<string, string>>, reason: string) {
  return hoverTooltip((view, pos) => {
    const line = view.state.doc.lineAt(pos);
    const match = KEY_LINE.exec(line.text);
    const key = match?.[1];
    const hint = key && Object.hasOwn(hints, key) ? hints[key] : undefined;
    if (line.from < view.state.field(lockedField).end) {
      return {
        pos: line.from,
        end: line.to,
        above: true,
        create: () => ({ dom: hint ? tipDom(key!, hint, reason) : tipDom("Locked", reason) }),
      };
    }
    if (!hint || !match || pos > line.from + match[0].length) return null;
    return { pos: line.from, end: line.from + match[0].length, above: true, create: () => ({ dom: tipDom(key!, hint) }) };
  });
}

function svg(paths: [string, Record<string, string>][]) {
  const ns = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(ns, "svg");
  for (const [name, value] of Object.entries({
    viewBox: "0 0 24 24",
    width: "12",
    height: "12",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "2",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
  })) {
    icon.setAttribute(name, value);
  }
  for (const [tag, attributes] of paths) {
    const part = document.createElementNS(ns, tag);
    for (const [name, value] of Object.entries(attributes)) part.setAttribute(name, value);
    icon.append(part);
  }
  return icon;
}

/** In place of a locked line's number. */
class LockMarker extends GutterMarker {
  constructor(readonly reason: string) {
    super();
  }
  eq(other: GutterMarker) {
    return other instanceof LockMarker && other.reason === this.reason;
  }
  toDOM() {
    const mark = document.createElement("span");
    mark.className = "cm-lockMark";
    mark.title = this.reason;
    // Lucide's "lock".
    mark.append(svg([["rect", { width: "18", height: "11", x: "3", y: "11", rx: "2", ry: "2" }], ["path", { d: "M7 11V7a5 5 0 0 1 10 0v4" }]]));
    return mark;
  }
}

const lockedLine = Decoration.line({ class: "cm-lockedLine" });

/** The locked lines' grey and their lock marks. */
function lockedLook(reason: string) {
  const marker = new LockMarker(reason);
  return [
    lineNumberMarkers.compute([lockedField], (state) => {
      const builder = new RangeSetBuilder<GutterMarker>();
      for (let n = 1; n <= state.field(lockedField).lines; n++) builder.add(state.doc.line(n).from, state.doc.line(n).from, marker);
      return builder.finish();
    }),
    EditorView.decorations.compute([lockedField], (state) => {
      const builder = new RangeSetBuilder<Decoration>();
      for (let n = 1; n <= state.field(lockedField).lines; n++) builder.add(state.doc.line(n).from, state.doc.line(n).from, lockedLine);
      return builder.finish();
    }),
  ];
}

const setProblems = StateEffect.define<readonly CodeProblem[]>();

/** A problem's message, under its line. */
class ProblemWidget extends WidgetType {
  constructor(readonly messages: readonly string[]) {
    super();
  }
  eq(other: ProblemWidget) {
    return other.messages.join("\n") === this.messages.join("\n");
  }
  toDOM() {
    const dom = document.createElement("div");
    dom.className = "cm-problemText";
    for (const message of this.messages) {
      const line = document.createElement("div");
      line.textContent = message;
      dom.append(line);
    }
    return dom;
  }
  ignoreEvent() {
    return true;
  }
}

const problemLine = Decoration.line({ class: "cm-problemLine" });

/** The problems' lines, red, each with its messages under it; they follow the text as it is edited. */
const problemsField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, tr) {
    let next = marks.map(tr.changes);
    for (const effect of tr.effects) {
      if (effect.is(setLocked)) next = Decoration.none;
      if (effect.is(setProblems)) next = problemMarks(tr.state, effect.value);
    }
    return next;
  },
  provide: (field) => [
    EditorView.decorations.from(field),
    gutterLineClass.compute([field], (state) => {
      const builder = new RangeSetBuilder<GutterMarker>();
      state.field(field).between(0, state.doc.length, (from, _to, mark) => {
        if (mark.spec.class === "cm-problemLine") builder.add(from, from, problemGutter);
      });
      return builder.finish();
    }),
  ],
});

const problemGutter = new (class extends GutterMarker {
  elementClass = "cm-problemGutter";
})();

function problemMarks(state: EditorState, problems: readonly CodeProblem[]) {
  const { lines } = state.field(lockedField);
  const byLine = new Map<number, string[]>();
  for (const problem of problems) {
    if (problem.line === null) continue;
    const number = lines + problem.line;
    if (number < 1 || number > state.doc.lines) continue;
    byLine.set(number, [...(byLine.get(number) ?? []), problem.message]);
  }
  const marks = [...byLine]
    .sort(([a], [b]) => a - b)
    .flatMap(([number, messages]) => {
      const line = state.doc.line(number);
      return [
        problemLine.range(line.from),
        Decoration.widget({ widget: new ProblemWidget(messages), block: true, side: 1 }).range(line.to),
      ];
    });
  return Decoration.set(marks, true);
}

const editorTheme = EditorView.theme({
  "&": { maxHeight: "640px", backgroundColor: "transparent" },
  ".cm-content, .cm-gutter": { minHeight: "176px" },
  ".cm-gutters": { backgroundColor: "transparent" },
  ".cm-lockedLine": { backgroundColor: "color-mix(in oklab, var(--muted) 85%, transparent)" },
  ".cm-lockedLine, .cm-lockedLine *": { color: "var(--muted-foreground) !important", fontStyle: "normal !important" },
  ".cm-lockMark": { display: "inline-flex", alignItems: "center", color: "var(--muted-foreground)", cursor: "help" },
  ".cm-problemLine": {
    backgroundColor: "var(--status-critical-surface)",
    boxShadow: "inset 2px 0 0 var(--destructive)",
  },
  ".cm-problemText": {
    padding: "1px 12px 5px 10px",
    backgroundColor: "var(--status-critical-surface)",
    color: "var(--status-critical-text)",
    fontFamily: "var(--font-sans), ui-sans-serif, sans-serif",
    fontSize: "12px",
    boxShadow: "inset 2px 0 0 var(--destructive)",
  },
  ".cm-problemGutter": { color: "var(--destructive)", fontWeight: "700" },
});
