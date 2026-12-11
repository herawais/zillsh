"use client";

import { Search } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { Pager } from "@/components/kit/pager";
import { Input } from "@/components/ui/input";
import { typing } from "./shell";

/**
 * The toolbar of every list, a 40px band directly under the page bar or the tabs
 * (or a ListHeading, when the page has more than its list):
 * a 28px search first, then filters as 28px menus, then the count on the right,
 * or on a paginated list the pager in its place. "/" anywhere outside a field
 * focuses the search.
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
    <div
      data-list-toolbar
      className="-mx-(--inset) flex min-h-10 flex-wrap items-center gap-2 border-b px-(--inset) py-1.5 [[data-list-heading]+&]:border-t"
    >
      <label className="relative flex min-w-[180px] flex-[0_1_280px] items-center">
        <Search aria-hidden className="pointer-events-none absolute left-2 size-3.5 text-muted-foreground" />
        <Input
          ref={input}
          type="search"
          aria-label={search.placeholder}
          aria-keyshortcuts="/"
          placeholder={search.placeholder}
          value={search.value}
          onChange={(event) => search.onChange(event.target.value)}
          className="h-7 pr-7 pl-7"
        />
        <kbd
          aria-hidden
          className="pointer-events-none absolute right-1.5 rounded-sm border px-1 font-sans text-tag text-muted-foreground"
        >
          /
        </kbd>
      </label>
      {/* Filters are 28px, whatever the select's own size. */}
      {filters && <div className="flex flex-wrap items-center gap-2 [&_select]:h-7">{filters}</div>}
      {pager ? (
        <Pager {...pager} />
      ) : (
        count && <span className="ml-auto text-xs text-muted-foreground tabular-nums">{count}</span>
      )}
    </div>
  );
}
