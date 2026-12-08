"use client";

import { Search } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { Pager } from "@/components/kit/pager";
import { Input } from "@/components/ui/input";

/**
 * The toolbar of every list, directly under the page header or the tabs: the
 * search first, on the left, then filters, then the count on the right, or on a
 * paginated list the pager in its place. "/" anywhere outside a field focuses the
 * search.
 */
export function ListToolbar({
  search,
  filters,
  count,
  pager,
}: {
  search: { placeholder: string; value: string; onChange(value: string): void };
  filters?: ReactNode;
  /** For example "3 servers". */
  count?: string;
  /** A paginated list: its full count, and rows a page (25). Replaces `count`. */
  pager?: { total: number; pageSize?: number };
}) {
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      if (typing(event.target)) return;
      event.preventDefault(); // focus the search without typing "/" into it
      input.current?.focus();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div data-list-toolbar className="flex flex-wrap items-center gap-3">
      <label className="relative flex min-w-[200px] flex-[0_1_320px] items-center">
        <Search aria-hidden className="pointer-events-none absolute left-3 size-4 text-muted-foreground" />
        <Input
          ref={input}
          type="search"
          aria-label={search.placeholder}
          placeholder={search.placeholder}
          value={search.value}
          onChange={(event) => search.onChange(event.target.value)}
          className="pr-9 pl-9"
        />
        <kbd
          aria-hidden
          className="pointer-events-none absolute right-2 rounded border px-1.5 font-sans text-xs leading-[18px] text-muted-foreground"
        >
          /
        </kbd>
      </label>
      {filters}
      {pager ? (
        <Pager {...pager} />
      ) : (
        count && <span className="ml-auto text-[13px] text-muted-foreground">{count}</span>
      )}
    </div>
  );
}

/** Whether a key press is someone typing: in a field, or inside an open dialog or menu. */
function typing(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) ||
    target.closest('[role="dialog"], [role="alertdialog"], [role="menu"]') !== null
  );
}
