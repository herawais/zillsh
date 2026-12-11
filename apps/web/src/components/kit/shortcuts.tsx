"use client";

import { Fragment, useEffect, useRef } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { typing } from "./shell";

/** The second key after `G`, and the team page it opens. */
export const goKeys = { o: "overview", i: "instances", s: "servers", a: "activity", t: "settings" } as const;
export type GoTo = (typeof goKeys)[keyof typeof goKeys];

/** A team's page for `G` then a key: its Overview, Instances, Servers, Activity, or Settings (General). */
export function goToPath(teamId: string, to: GoTo): string {
  const base = `/teams/${teamId}`;
  return to === "overview" ? base : to === "settings" ? `${base}/settings/general` : `${base}/${to}`;
}

/** How long `G` waits for its second key. */
export const SEQUENCE_MS = 1_000;

export type Shortcut =
  /** ⌘K or Ctrl+K: open or close the command menu. */
  | { kind: "menu" }
  /** `G`: wait for the second key. */
  | { kind: "then" }
  /** `G` then O, I, S, A or T. */
  | { kind: "go"; to: GoTo }
  /** A single letter: the page's action with that shortcut, if any (`C`: New instance, Add server). */
  | { kind: "action"; key: string }
  /** `?`: every shortcut, in a dialog. */
  | { kind: "help" };

type Press = Pick<
  KeyboardEvent,
  "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "repeat" | "isComposing" | "defaultPrevented" | "target"
>;

/** Inside the web shell or a code editor, where Ctrl+K is theirs. */
function inShellOrEditor(target: EventTarget | null) {
  return target instanceof Element && target.closest(".xterm, .cm-editor") !== null;
}

/** Inside a dialog or menu other than the command menu, which the command menu must not open over. */
function inOtherOverlay(target: EventTarget | null) {
  return (
    target instanceof Element &&
    target.closest('[role="dialog"], [role="alertdialog"], [role="menu"]') !== null &&
    target.closest("[data-command-menu]") === null
  );
}

/**
 * What a key press asks for, if anything. `afterG`: `G` came just before.
 *
 * ⌘K opens the command menu from anywhere, even a field; Ctrl+K too, except in the
 * web shell or a code editor, which keep it. The single keys never fire while
 * someone types: in a field, the web shell, a code editor, or a dialog or menu.
 */
export function shortcutOf(event: Press, afterG: boolean): Shortcut | undefined {
  if (event.isComposing) return undefined;
  const key = event.key.toLowerCase();

  if (key === "k" && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey) {
    if (!event.metaKey && inShellOrEditor(event.target)) return undefined;
    if (inOtherOverlay(event.target)) return undefined;
    return { kind: "menu" };
  }

  if (event.defaultPrevented || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return undefined;
  if (typing(event.target)) return undefined;
  if (event.key === "?") return { kind: "help" };
  if (event.shiftKey || !/^[a-z]$/.test(key)) return undefined;
  if (afterG) return key in goKeys ? { kind: "go", to: goKeys[key as keyof typeof goKeys] } : undefined;
  if (key === "g") return { kind: "then" };
  return { kind: "action", key: key.toUpperCase() };
}

/**
 * Listens for the shortcuts on the whole document. Each handler says whether it
 * acted: only then is the key's default prevented. ⌘K and Ctrl+K are read before
 * anything else on the page (the capture phase), so they work from any field.
 */
export function useShortcuts(handlers: {
  menu(): void;
  go(to: GoTo): boolean;
  action(key: string): boolean;
  help(): void;
}) {
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });

  useEffect(() => {
    let afterG = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    function onKeyDown(event: KeyboardEvent) {
      // A modifier on its own (Shift for "?") neither starts nor ends a sequence.
      if (["Shift", "Control", "Alt", "Meta"].includes(event.key)) return;
      const shortcut = shortcutOf(event, afterG);
      clearTimeout(timer);
      afterG = false;
      if (!shortcut) return;

      const { menu, go, action, help } = latest.current;
      let acted = true;
      switch (shortcut.kind) {
        case "then":
          afterG = true;
          timer = setTimeout(() => (afterG = false), SEQUENCE_MS);
          return;
        case "menu":
          event.stopPropagation(); // the command menu's, not the field's or the terminal's
          menu();
          break;
        case "go":
          acted = go(shortcut.to);
          break;
        case "action":
          acted = action(shortcut.key);
          break;
        case "help":
          help();
          break;
      }
      if (acted) event.preventDefault();
    }

    document.addEventListener("keydown", onKeyDown, { capture: true });
    return () => {
      clearTimeout(timer);
      document.removeEventListener("keydown", onKeyDown, { capture: true });
    };
  }, []);
}

/** A shortcut's keys as Tag-size hints: "G" "I", or with `then` between them for a sequence. */
export function Keys({ keys, then = false, className }: { keys: string[]; then?: boolean; className?: string }) {
  return (
    <span data-keys className={cn("inline-flex shrink-0 items-center gap-1", className)}>
      {keys.map((key, index) => (
        <Fragment key={`${index}-${key}`}>
          {then && index > 0 && <span className="text-xs text-muted-foreground">then</span>}
          <kbd className="inline-flex h-4 min-w-4 items-center justify-center rounded-sm border px-1 font-sans text-tag text-muted-foreground">
            {key}
          </kbd>
        </Fragment>
      ))}
    </span>
  );
}

type ShortcutRow = { label: string; keys: string[]; then?: boolean; or?: string[] };

/** Every shortcut, as the `?` dialog lists them. */
export const shortcutGroups: { title: string; rows: ShortcutRow[] }[] = [
  {
    title: "Anywhere",
    rows: [
      { label: "Open the command menu", keys: ["⌘", "K"], or: ["Ctrl", "K"] },
      { label: "Go to Overview", keys: ["G", "O"], then: true },
      { label: "Go to Instances", keys: ["G", "I"], then: true },
      { label: "Go to Servers", keys: ["G", "S"], then: true },
      { label: "Go to Activity", keys: ["G", "A"], then: true },
      { label: "Go to Settings", keys: ["G", "T"], then: true },
      { label: "Collapse or expand the sidebar", keys: ["["] },
      { label: "Show keyboard shortcuts", keys: ["?"] },
    ],
  },
  {
    title: "On a list",
    rows: [
      { label: "Create: New instance, or Add server", keys: ["C"] },
      { label: "Search the list", keys: ["/"] },
    ],
  },
];

/** The `?` dialog: every shortcut, by where it works. */
export function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange(open: boolean): void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>
            They don&apos;t work while you type in a field, the shell or a code editor, except ⌘K.
          </DialogDescription>
        </DialogHeader>
        {shortcutGroups.map((group) => (
          <section key={group.title} aria-label={group.title} className="grid gap-1">
            <h3 className="text-xs text-muted-foreground">{group.title}</h3>
            <dl className="grid">
              {group.rows.map((row) => (
                <div key={row.label} className="flex h-7 items-center gap-3">
                  <dt className="min-w-0 flex-1 truncate">{row.label}</dt>
                  <dd className="flex items-center gap-1.5">
                    <Keys keys={row.keys} then={row.then} />
                    {row.or && (
                      <>
                        <span className="text-xs text-muted-foreground">or</span>
                        <Keys keys={row.or} />
                      </>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
        <DialogFooter showCloseButton />
      </DialogContent>
    </Dialog>
  );
}
