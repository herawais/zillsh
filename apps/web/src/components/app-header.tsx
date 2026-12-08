"use client";

import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * The top of every page with a session: the Zill mark, the team switcher, the
 * current team's sections, then the live indicator, the notification bell and
 * the user menu. The team comes from the URL; outside a team the sections are
 * shown disabled.
 *
 * The slots may be server components that read the request: each waits behind
 * its own Suspense boundary, so the rest of the header shows at once.
 */
export function AppHeader({
  teamSwitcher,
  live,
  notifications,
  userMenu,
}: {
  teamSwitcher: ReactNode;
  /** The live connection's state, filled by T-044. */
  live?: ReactNode;
  notifications: ReactNode;
  userMenu: ReactNode;
}) {
  const { teamId } = useParams<{ teamId?: string }>();
  const pathname = usePathname();
  const base = teamId ? `/teams/${teamId}` : undefined;
  const sections = [
    { label: "Projects", href: base && `${base}/projects` },
    { label: "Servers", href: base && `${base}/servers` },
    { label: "Activity", href: base && `${base}/activity` },
    // The team record: its first tab, and every tab under /settings.
    { label: "Settings", href: base && `${base}/settings/general`, under: base && `${base}/settings` },
  ];

  return (
    <header className="border-b bg-card">
      <div className="mx-auto flex min-h-14 max-w-[1240px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2 sm:px-6">
        <Link href="/" className="flex items-center gap-2 text-[17px] font-bold text-foreground">
          <span
            aria-hidden
            className="inline-flex size-[26px] items-center justify-center rounded-[7px] bg-primary text-[15px] text-primary-foreground"
          >
            Z
          </span>
          Zill
        </Link>
        <Suspense fallback={<Skeleton className="h-8 w-28" />}>{teamSwitcher}</Suspense>
        <nav aria-label="Main" className="flex grow flex-wrap gap-x-5 gap-y-1">
          {sections.map(({ label, href, under }) =>
            href ? (
              <Link
                key={label}
                href={href}
                aria-current={inSection(pathname, under ?? href) ? "page" : undefined}
                className={cn(
                  "text-muted-foreground hover:text-foreground",
                  inSection(pathname, under ?? href) && "font-semibold text-foreground",
                )}
              >
                {label}
              </Link>
            ) : (
              <span key={label} aria-disabled="true" className="text-muted-foreground/60">
                {label}
              </span>
            ),
          )}
        </nav>
        <div className="flex items-center gap-3">
          {live}
          <Suspense fallback={<div className="size-9" />}>{notifications}</Suspense>
          <Suspense fallback={<Skeleton className="size-8 rounded-full" />}>{userMenu}</Suspense>
        </div>
      </div>
    </header>
  );
}

function inSection(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}
