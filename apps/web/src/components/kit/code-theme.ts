import { HighlightStyle, StreamLanguage, syntaxHighlighting, type StreamParser } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";

/** The languages CodeEditor and DiffView highlight: odoo.conf's INI, and requirements.txt. */
export type CodeLanguage = "ini" | "requirements";

/**
 * INI as odoo.conf writes it: `[section]` headers, `key = value` lines and
 * comments starting with `;` or `#`. A value reads as a number or a boolean when
 * it is one, else as text.
 */
const ini: StreamParser<{ value: boolean }> = {
  name: "ini",
  startState: () => ({ value: false }),
  token(stream, state) {
    if (stream.sol()) {
      state.value = false;
      if (stream.match(/^[ \t]*[;#]/, false)) {
        stream.skipToEnd();
        return "comment";
      }
      if (stream.match(/^[ \t]*\[/, false)) {
        stream.skipToEnd();
        return "heading";
      }
    }
    if (stream.eatSpace()) return null;
    if (!state.value) {
      if (stream.eat("=")) {
        state.value = true;
        return "operator";
      }
      stream.eatWhile(/[^=\s]/);
      return "propertyName";
    }
    if (stream.match(/^(True|False|true|false|None)[ \t]*$/)) return "bool";
    if (stream.match(/^-?[0-9]+(\.[0-9]+)?[ \t]*$/)) return "number";
    stream.skipToEnd();
    return "string";
  },
};

/**
 * requirements.txt: a package name, then its extras, version specifiers and an
 * environment marker after `;`; comments start with `#`.
 */
const requirements: StreamParser<{ name: boolean }> = {
  name: "requirements",
  startState: () => ({ name: true }),
  token(stream, state) {
    if (stream.sol()) state.name = true;
    if (stream.eatSpace()) return null;
    if (stream.peek() === "#") {
      stream.skipToEnd();
      return "comment";
    }
    if (state.name) {
      state.name = false;
      if (stream.match(/^[A-Za-z0-9._-]+/)) return "propertyName";
    }
    if (stream.match(/^\[[^\]]*\]?/)) return "meta";
    if (stream.match(/^(~=|===|==|!=|<=|>=|<|>)/)) return "operator";
    if (stream.eat(";")) {
      stream.skipToEnd();
      return "meta";
    }
    if (stream.match(/^[A-Za-z0-9.*+!_-]+/)) return "number";
    stream.next();
    return null;
  },
};

const parsers: Record<CodeLanguage, StreamParser<unknown>> = {
  ini: ini as StreamParser<unknown>,
  requirements: requirements as StreamParser<unknown>,
};

/** The language extension for `language`, with the kit's highlighting. */
export function languageOf(language: CodeLanguage) {
  return [StreamLanguage.define(parsers[language]), syntaxHighlighting(kitHighlight)];
}

// Colors come from globals.css, so light and dark follow the theme.
const kitHighlight = HighlightStyle.define([
  { tag: tags.comment, color: "var(--muted-foreground)", fontStyle: "italic" },
  { tag: tags.heading, color: "var(--muted-foreground)", fontWeight: "600" },
  { tag: tags.propertyName, color: "var(--primary)" },
  { tag: [tags.operator, tags.meta], color: "var(--muted-foreground)" },
  { tag: [tags.number, tags.bool], color: "var(--tag-enterprise-text)" },
  { tag: tags.string, color: "var(--foreground)" },
]);

/**
 * The editors' look, in the kit's colors and monospace font: the card's
 * surface, muted line numbers, the ring's color for the cursor and selection,
 * and the status colors for problems and changed lines.
 */
export const kitEditorTheme = EditorView.theme({
  "&": {
    color: "var(--foreground)",
    // The editor's frame paints it: a card, or muted while read-only.
    backgroundColor: "transparent",
    // Mono 12/18, as every piece of code in the dashboard.
    fontSize: "12px",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: "var(--font-mono), ui-monospace, monospace",
    lineHeight: "18px",
  },
  ".cm-content": { padding: "8px 0", caretColor: "var(--foreground)" },
  ".cm-line": { padding: "0 12px 0 8px" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--foreground)" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
    backgroundColor: "color-mix(in oklab, var(--ring) 22%, transparent)",
  },
  ".cm-gutters": {
    backgroundColor: "var(--rail)",
    color: "var(--muted-foreground)",
    borderRight: "1px solid var(--border)",
  },
  ".cm-lineNumbers .cm-gutterElement": {
    minWidth: "3ch",
    padding: "0 8px 0 10px",
    display: "flex",
    alignItems: "center",
    justifyContent: "flex-end",
  },
  ".cm-tooltip": {
    backgroundColor: "var(--popover)",
    color: "var(--popover-foreground)",
    border: "1px solid var(--border)",
    borderRadius: "var(--radius-xl)",
    boxShadow: "var(--popover-shadow)",
  },
  // CodeMirror makes a tooltip's own element the .cm-tooltip.
  ".cm-tooltip.cm-kitTip": {
    display: "flex",
    flexDirection: "column",
    gap: "2px",
    padding: "6px 10px",
    fontFamily: "var(--font-sans), ui-sans-serif, sans-serif",
    fontSize: "12px",
    lineHeight: "1.45",
    width: "max-content",
    // A tooltip floats above the page, like a popover: its own width.
    maxWidth: "min(360px, 90vw)",
  },
  ".cm-kitTip strong": { fontFamily: "var(--font-mono), ui-monospace, monospace", fontWeight: "600" },
});
