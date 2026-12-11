import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * A list's or a page's state in place of its content: a centered 120px block with
 * one line of text and its action, if any. Lists show their empty, loading and
 * error states in one, inside the list; a page without its content (not found,
 * not allowed) shows its reason in one.
 */
export function EmptyState({
  children,
  state,
  className,
}: {
  children: ReactNode;
  /** "loading" is announced as a status, "error" as an alert. */
  state?: "loading" | "error";
  className?: string;
}) {
  return (
    <div
      data-empty-state
      role={state === "loading" ? "status" : state === "error" ? "alert" : undefined}
      className={cn(
        "flex min-h-30 flex-col items-center justify-center gap-1 px-(--inset) py-4 text-center text-muted-foreground",
        state === "error" && "text-destructive",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** What a list shows while it cannot be loaded. */
export const LIST_ERROR = "This list could not be loaded. Reload the page to try again.";

/**
 * A page's reason for showing nothing else, under its page bar (not found, not
 * allowed): a centered block across the content width, with a Line under it.
 */
export function PageMessage({ children }: { children: ReactNode }) {
  return (
    <div data-page-message className="-mx-(--inset) border-b">
      <EmptyState>{children}</EmptyState>
    </div>
  );
}
