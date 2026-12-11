"use client";

import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * A table row that opens `href` when clicked anywhere, except on its own
 * controls and on what they open (a menu or dialog, which React bubbles here
 * from their portals). The row's first cell also holds a real link, for the
 * keyboard and for opening in a new tab.
 */
export function ClickableRow({
  href,
  className,
  children,
  ...rest
}: { href: string; className?: string; children: ReactNode } & Record<`data-${string}`, unknown>) {
  const router = useRouter();
  return (
    <tr
      {...rest}
      className={cn("cursor-pointer", className)}
      onClick={(event) => {
        const target = event.target as Element;
        if (!event.currentTarget.contains(target)) return; // from a portal: a menu or dialog
        if (target.closest("a, button, input, select, textarea, label")) return;
        if (window.getSelection()?.toString()) return; // selecting text is not a click
        router.push(href);
      }}
    >
      {children}
    </tr>
  );
}
