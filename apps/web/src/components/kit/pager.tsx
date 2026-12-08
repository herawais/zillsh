"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { PAGE_SIZE, pageOf } from "@/lib/paging";
import { cn } from "@/lib/utils";

// The pager and the search read the URL: render them under a Suspense boundary, as
// every page's async part already is.

/** The current page from `?page=`, with the offset and limit to ask the API for. */
export function usePage(pageSize = PAGE_SIZE) {
  return pageOf(useSearchParams().get("page"), pageSize);
}

/** The current URL with `changes` applied; null removes a parameter, and page 1 is no ?page=. */
function hrefWith(pathname: string, params: URLSearchParams, changes: Record<string, string | null>) {
  const next = new URLSearchParams(params);
  for (const [name, value] of Object.entries(changes)) {
    if (value === null || (name === "page" && value === "1")) next.delete(name);
    else next.set(name, value);
  }
  const query = next.toString();
  return query ? `${pathname}?${query}` : pathname;
}

/**
 * Where a paginated list is: "26–50 of 132", then ‹ and ›, which open the
 * previous and next page through `?page=`. Always shown, at the right end of the
 * list toolbar, so it never moves; the arrows are disabled at the ends.
 */
export function Pager({ total, pageSize = PAGE_SIZE }: { total: number; pageSize?: number }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const { page, offset } = pageOf(params.get("page"), pageSize);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const first = offset + 1;
  const last = Math.min(offset + pageSize, total);
  const range = first <= last ? `${first}–${last}` : "0";
  // From a page past the end (rows were removed meanwhile), ‹ goes to the last one.
  const previous = page > 1 ? Math.min(page - 1, pages) : null;
  const next = page < pages ? page + 1 : null;
  const to = (target: number | null) =>
    target === null ? null : hrefWith(pathname, params, { page: String(target) });

  return (
    <div data-pager className="ml-auto flex items-center gap-2 text-[13px] text-muted-foreground">
      <span className="tabular-nums">
        {range} of {total}
      </span>
      <span className="flex">
        <Arrow label="Previous page" href={to(previous)}>
          <ChevronLeft />
        </Arrow>
        <Arrow label="Next page" href={to(next)}>
          <ChevronRight />
        </Arrow>
      </span>
    </div>
  );
}

function Arrow({ label, href, children }: { label: string; href: string | null; children: ReactNode }) {
  const className = "size-8 text-foreground";
  return href ? (
    <Link href={href} aria-label={label} className={cn(buttonVariants({ variant: "ghost", size: "icon" }), className)}>
      {children}
    </Link>
  ) : (
    <Button variant="ghost" size="icon" aria-label={label} disabled className={className}>
      {children}
    </Button>
  );
}

/**
 * A paginated list's search or filter, kept in the URL as `?<name>=` so the page
 * can ask the API for it. Changing it returns the list to page 1; with `delay`
 * (for a search box) the URL changes once typing pauses. Returns the value to
 * show, at once, and the function to change it.
 */
export function useListParam(name: string, delay = 0): [string, (value: string) => void] {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const inUrl = params.get(name) ?? "";
  // `seen`: the URL's value at the last render; `wrote`: what we last put there.
  const [state, setState] = useState({ value: inUrl, seen: inUrl, wrote: null as string | null });
  if (inUrl !== state.seen) {
    // Our own change keeps what was typed since; any other (Back, a link) shows the URL's.
    setState({ value: inUrl === state.wrote ? state.value : inUrl, seen: inUrl, wrote: null });
  }
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  function change(next: string) {
    setState((current) => ({ ...current, value: next }));
    clearTimeout(timer.current);
    const href = hrefWith(pathname, params, { [name]: next || null, page: null });
    timer.current = setTimeout(() => {
      setState((current) => ({ ...current, wrote: next }));
      router.replace(href, { scroll: false });
    }, delay);
  }

  return [state.value, change];
}
