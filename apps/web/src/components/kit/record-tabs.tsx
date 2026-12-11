"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

export type RecordTab = { label: string; href: string };

/**
 * A record's tabs, at the foot of its record header, or under the page bar on
 * Team settings: the overview first, Settings last. 32px, Base weight 500, the
 * current one underlined in Ink. Each is a link to its own URL, so a tab can be
 * linked to and reloaded; the current one has aria-current="page". A page under a
 * tab's URL belongs to that tab. Too many for a narrow window, they scroll inside
 * themselves.
 */
export function RecordTabs({ tabs, className }: { tabs: RecordTab[]; className?: string }) {
  const pathname = usePathname();
  const current = currentTab(tabs, pathname);
  return (
    <nav aria-label="Sections" className={cn("-mb-px overflow-x-auto [scrollbar-width:thin]", className)}>
      <ul className="flex gap-x-5">
        {tabs.map((tab) => {
          const active = tab.href === current;
          return (
            <li key={tab.href} className="shrink-0">
              <Link
                href={tab.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-8 items-center border-b-2 border-transparent font-medium text-muted-foreground hover:text-foreground focus-visible:rounded-none focus-visible:outline-offset-[-2px]",
                  active && "border-foreground text-foreground",
                )}
              >
                {tab.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** The tab whose URL is the longest one equal to, or a parent of, the current path. */
function currentTab(tabs: RecordTab[], pathname: string) {
  return tabs
    .filter((tab) => pathname === tab.href || pathname.startsWith(`${tab.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
}
