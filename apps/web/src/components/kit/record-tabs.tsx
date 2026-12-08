"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

export type RecordTab = { label: string; href: string };

/**
 * A record's tabs, directly under its page header: the overview first, Settings
 * last. Each is a link to its own URL, so a tab can be linked to and reloaded;
 * the current one has aria-current="page". A page under a tab's URL belongs to
 * that tab.
 */
export function RecordTabs({ tabs }: { tabs: RecordTab[] }) {
  const pathname = usePathname();
  const current = currentTab(tabs, pathname);
  return (
    <nav aria-label="Sections" className="border-b">
      <ul className="flex flex-wrap gap-x-6">
        {tabs.map((tab) => {
          const active = tab.href === current;
          return (
            <li key={tab.href}>
              <Link
                href={tab.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "-mb-px block border-b-2 border-transparent py-2.5 text-muted-foreground hover:text-foreground",
                  active && "border-primary font-semibold text-foreground",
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
