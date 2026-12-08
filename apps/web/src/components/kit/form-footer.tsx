"use client";

import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { useHydrated } from "@/hooks/use-hydrated";

/**
 * The end of every form, in pages, tabs and dialogs alike: "Unsaved changes" on
 * the left, then Cancel, then Save on the right. Save submits the enclosing
 * form and is enabled only when something changed; ⌘S or Ctrl+S does the same.
 * While there are unsaved changes, reloading or closing the page asks first.
 * A form that creates something names its submit after it ("Create project").
 */
export function FormFooter({
  dirty,
  saving,
  onCancel,
  submitLabel = "Save",
  savingLabel = "Saving…",
}: {
  dirty: boolean;
  saving: boolean;
  onCancel(): void;
  submitLabel?: string;
  savingLabel?: string;
}) {
  const hydrated = useHydrated();
  const footer = useRef<HTMLDivElement>(null);
  const latest = useRef({ dirty, saving });

  useEffect(() => {
    latest.current = { dirty, saving };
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
      if (latest.current.dirty && !latest.current.saving) form.requestSubmit();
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

  return (
    <div
      ref={footer}
      data-form-footer
      className="flex flex-wrap items-center gap-3 rounded-xl border bg-card px-5 py-3.5"
    >
      <span className="flex grow items-center gap-2 text-[13px] text-muted-foreground">
        {dirty && (
          <>
            <span aria-hidden className="size-2 rounded-full bg-status-warning" />
            Unsaved changes
          </>
        )}
      </span>
      <Button type="button" variant="outline" className="h-9 px-3.5 font-semibold" disabled={saving} onClick={onCancel}>
        Cancel
      </Button>
      <Button type="submit" className="h-9 px-4 font-semibold" disabled={!hydrated || !dirty || saving}>
        {saving ? savingLabel : submitLabel}
      </Button>
    </div>
  );
}
