"use client";

import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * The top of every page with a session: the Zillsh mark and the current team's
 * sections on the left; the live indicator, the team switcher, the notification
 * bell and the user menu on the right (the owner moved the switcher there). The team comes from the URL; outside a team the sections are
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
          Zillsh
        </Link>
        {/* The sections read the URL, which is known only at request time. */}
        <Suspense fallback={<Sections />}>
          <HeaderNav />
        </Suspense>
        <div className="flex items-center gap-3">
          {live}
          <Suspense fallback={<Skeleton className="h-8 w-28" />}>{teamSwitcher}</Suspense>
          <Suspense fallback={<div className="size-9" />}>{notifications}</Suspense>
          <Suspense fallback={<Skeleton className="size-8 rounded-full" />}>{userMenu}</Suspense>
        </div>
      </div>
    </header>
  );
}

/** The current team's sections, from the URL. */
function HeaderNav() {
  const { teamId } = useParams<{ teamId?: string }>();
  const pathname = usePathname();
  return <Sections teamId={teamId} pathname={pathname} />;
}

/** The sections of team `teamId`, or disabled ones outside a team. */
function Sections({ teamId, pathname = "" }: { teamId?: string; pathname?: string }) {
  const base = teamId ? `/teams/${teamId}` : undefined;
  const sections = [
    // The team's own page: current there only, not under its other sections.
    { label: "Overview", href: base, exact: true },
    { label: "Instances", href: base && `${base}/instances` },
    { label: "Servers", href: base && `${base}/servers` },
    { label: "Activity", href: base && `${base}/activity` },
    // The team record: its first tab, and every tab under /settings.
    { label: "Settings", href: base && `${base}/settings/general`, under: base && `${base}/settings` },
  ];
  return (
    <nav aria-label="Main" className="flex grow flex-wrap gap-x-5 gap-y-1">
      {sections.map(({ label, href, under, exact }) => {
        if (!href) {
          return (
            <span key={label} aria-disabled="true" className="text-muted-foreground/60">
              {label}
            </span>
          );
        }
        const current = exact ? pathname === href : inSection(pathname, under ?? href);
        return (
          <Link
            key={label}
            href={href}
            aria-current={current ? "page" : undefined}
            className={cn("text-muted-foreground hover:text-foreground", current && "font-semibold text-foreground")}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}

function inSection(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}
