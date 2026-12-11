"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useHydrated } from "@/hooks/use-hydrated";
import { cn } from "@/lib/utils";

/**
 * The end of every form in a page or a tab: a 44px bar across the content width,
 * at the foot of the form and sticky at the window's bottom while the form has
 * changes. "Unsaved changes" on the left, then Cancel, then Save at the right
 * padding, all 28px. Save submits the enclosing
 * form and is enabled only when something changed; ⌘S or Ctrl+S does the same.
 * While there are unsaved changes, reloading or closing the page asks first.
 * A form that creates something names its submit after it ("Create instance").
 * A form with nothing to change, such as joining a team as yourself, passes
 * `requireChanges={false}`: its submit is enabled from the start.
 * A step that goes back rather than discarding, such as a review before applying,
 * names its Cancel (`cancelLabel="Back"`); one whose submit must never be a
 * keystroke away, such as "Apply and restart", passes `shortcut={false}`, and
 * ⌘S then does nothing in it.
 * A page of several forms whose footers would mostly sit disabled, such as an
 * instance's Settings tab, passes `onlyWhenDirty`: the footer shows once its form
 * has changes, or while it saves, and is hidden otherwise.
 */
export function FormFooter({
  dirty,
  saving,
  onCancel,
  submitLabel = "Save",
  savingLabel = "Saving…",
  cancelLabel = "Cancel",
  requireChanges = true,
  shortcut = true,
  onlyWhenDirty = false,
}: {
  dirty: boolean;
  saving: boolean;
  onCancel(): void;
  submitLabel?: string;
  savingLabel?: string;
  cancelLabel?: string;
  requireChanges?: boolean;
  shortcut?: boolean;
  /** Hidden while the form has no changes and isn't saving. */
  onlyWhenDirty?: boolean;
}) {
  const hydrated = useHydrated();
  const footer = useRef<HTMLDivElement>(null);
  const ready = dirty || !requireChanges;
  const latest = useRef({ ready, saving, shortcut });

  useEffect(() => {
    latest.current = { ready, saving, shortcut };
  });

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key.toLowerCase() !== "s" || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) {
        return;
      }
      const form = footer.current?.closest("form");
      if (!form) return;
      const focused = document.activeElement?.closest("form");
      if (focused && focused !== form) return; // the form being edited saves, not this one
      event.preventDefault(); // never the browser's "Save page as"
      if (latest.current.shortcut && latest.current.ready && !latest.current.saving) form.requestSubmit();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!dirty || saving) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [dirty, saving]);

  // Hidden, it still keeps ⌘S from opening the browser's "Save page as" in its form.
  if (onlyWhenDirty && !dirty && !saving) return <div ref={footer} hidden />;

  return (
    <div
      ref={footer}
      data-form-footer
      data-sticky={dirty || undefined}
      className={cn(
        "-mx-(--inset) flex min-h-11 flex-wrap items-center justify-end gap-2 border-t bg-background px-(--inset) py-2",
        dirty && "sticky bottom-0 z-10",
      )}
    >
      <span className="flex grow items-center gap-2 text-xs text-muted-foreground">
        {dirty && (
          <>
            <span aria-hidden className="size-1.5 rounded-full bg-status-warning" />
            Unsaved changes
          </>
        )}
      </span>
      <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>
        {cancelLabel}
      </Button>
      <Button type="submit" disabled={!hydrated || !ready || saving}>
        {saving ? savingLabel : submitLabel}
      </Button>
    </div>
  );
}

/** In place of the footer, for someone who may not change the form: why, in a 44px band. */
export function FormNote({ children }: { children: ReactNode }) {
  return (
    <p data-form-note className="-mx-(--inset) flex min-h-11 items-center border-t px-(--inset) py-2 text-muted-foreground">
      {children}
    </p>
  );
}
