"use client";

import { Search, X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { typing } from "./shell";

/**
 * The toolbar of every list, on the ground above its card: the search first, with a
 * clear button once it has text, then the filters, then on the right the count or the
 * list's own controls (`end`: the Instances view switch, the log's Follow), all 36px.
 * "/" anywhere outside a field focuses the search.
 */
export function ListToolbar({
  search,
  filters,
  count,
  end,
}: {
  /** `describedBy`: the id of a hint on what the search takes. */
  search: { placeholder: string; value: string; onChange(value: string): void; describedBy?: string };
  filters?: ReactNode;
  /** For example "3 servers". */
  count?: string;
  /** At the right end, in place of a count. */
  end?: ReactNode;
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
      className="flex flex-wrap items-center gap-2"
    >
      <label className="relative flex min-w-[180px] flex-[0_1_320px] items-center max-sm:basis-full">
        <Search aria-hidden className="pointer-events-none absolute left-3 size-4 text-muted-foreground" />
        <Input
          ref={input}
          type="search"
          aria-label={search.placeholder}
          aria-describedby={search.describedBy}
          aria-keyshortcuts="/"
          placeholder={search.placeholder}
          value={search.value}
          onChange={(event) => search.onChange(event.target.value)}
          // The clear button below replaces the browser's own.
          className="pr-9 pl-9 [&::-webkit-search-cancel-button]:appearance-none"
        />
        {search.value ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              search.onChange("");
              input.current?.focus();
            }}
            className="absolute right-1.5 flex size-6 items-center justify-center rounded-sm text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <X aria-hidden className="size-3.5" />
          </button>
        ) : (
          <kbd
            aria-hidden
            className="pointer-events-none absolute right-2.5 rounded-sm border px-1 font-sans text-tag text-muted-foreground"
          >
            /
          </kbd>
        )}
      </label>
      {filters && <div className="flex flex-wrap items-center gap-2">{filters}</div>}
      {end ? (
        <div className="ml-auto flex items-center gap-2">{end}</div>
      ) : (
        count && <span className="ml-auto text-xs text-muted-foreground tabular-nums">{count}</span>
      )}
    </div>
  );
}
