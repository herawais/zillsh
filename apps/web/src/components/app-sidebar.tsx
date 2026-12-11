"use client";

import {
  Activity,
  Boxes,
  LayoutDashboard,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Server,
  Settings,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState, type ReactElement, type ReactNode, type Ref } from "react";
import { CommandsProvider } from "@/components/kit/commands";
import { ShellContent, SidebarProvider, useSidebar } from "@/components/kit/shell";
import { StatusGlyph } from "@/components/kit/status-pill";
import { useLiveEvents } from "@/components/live/use-live-events";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { api } from "@/lib/api/client";
import { totalOf } from "@/lib/paging";
import { cn } from "@/lib/utils";

/**
 * The shell of every page with a session: the sidebar on the left, and the page
 * (`children`, the <main>) in the rest of the window. The slots may be server
 * components that read the request: each waits behind its own Suspense boundary,
 * so the rest of the sidebar shows at once. `commandMenu` is ⌘K's menu and the
 * shortcuts (command-menu.tsx); pages offer it their actions (kit/commands.tsx).
 */
export function AppShell({
  teamSwitcher,
  live,
  notifications,
  userMenu,
  commandMenu,
  children,
}: {
  teamSwitcher: ReactNode;
  live?: ReactNode;
  notifications: ReactNode;
  userMenu: ReactNode;
  commandMenu?: ReactNode;
  children: ReactNode;
}) {
  const sidebar = useRef<HTMLElement>(null);
  return (
    <SidebarProvider sidebar={sidebar}>
      <CommandsProvider>
        <div className="flex min-h-svh">
          <AppSidebar
            ref={sidebar}
            teamSwitcher={teamSwitcher}
            live={live}
            notifications={notifications}
            userMenu={userMenu}
          />
          <ShellContent>{children}</ShellContent>
        </div>
        <Suspense>{commandMenu}</Suspense>
      </CommandsProvider>
    </SidebarProvider>
  );
}

/**
 * The sidebar, 224px on Rail with a Line at its edge, sticky and full height:
 * the team switcher, the search, the team's sections, then Settings and a row
 * with the Live indicator, the bell and the user menu. From 1024px it collapses
 * to 48px of icons (`[` or the button at its foot); below, it is hidden and opens
 * as a sheet from the page bar's menu button. Outside a team it has no sections.
 *
 * A <header>, so it stays the page's banner landmark, as the top header was.
 */
function AppSidebar({
  ref,
  teamSwitcher,
  live,
  notifications,
  userMenu,
}: {
  ref: Ref<HTMLElement>;
  teamSwitcher: ReactNode;
  live?: ReactNode;
  notifications: ReactNode;
  userMenu: ReactNode;
}) {
  const shell = useSidebar();
  const open = shell?.sheetOpen ?? false;
  return (
    <TooltipProvider>
      {open && (
        <div aria-hidden className="fixed inset-0 z-30 bg-black/20 lg:hidden dark:bg-black/50" onClick={shell?.closeSheet} />
      )}
      <header
        ref={ref}
        id="sidebar"
        aria-label="Sidebar"
        data-sheet={open ? "open" : undefined}
        className={cn(
          "z-40 flex w-56 shrink-0 flex-col gap-1 border-r bg-rail px-2 pb-2",
          // Below 1024px: a sheet over the page, hidden until the menu button opens it.
          "max-lg:fixed max-lg:inset-y-0 max-lg:left-0 max-lg:invisible max-lg:-translate-x-full max-lg:transition-[translate,visibility] max-lg:duration-200 motion-reduce:transition-none",
          "max-lg:data-[sheet=open]:visible max-lg:data-[sheet=open]:translate-x-0 max-lg:data-[sheet=open]:shadow-popover",
          // From 1024px: beside the page, sticky, 48px of icons when collapsed.
          "lg:sticky lg:top-0 lg:h-svh lg:collapsed:w-12 lg:collapsed:px-1.5",
        )}
      >
        <div className="flex h-11 shrink-0 items-center">
          <Suspense fallback={<Skeleton className="h-8 w-full" />}>{teamSwitcher}</Suspense>
        </div>
        <SearchButton onClick={shell?.openSearch} />
        {/* The sections read the URL, which is known only at request time. */}
        <Suspense fallback={<nav aria-label="Main" className="flex-1" />}>
          <Sections />
        </Suspense>
        <div className="flex shrink-0 items-center gap-0.5 lg:collapsed:flex-col">
          <div className="min-w-0 flex-1 lg:collapsed:flex-none">{live}</div>
          <Suspense fallback={<div className="size-7" />}>{notifications}</Suspense>
          <Suspense fallback={<Skeleton className="size-7 rounded-full" />}>{userMenu}</Suspense>
          <CollapseButton />
        </div>
      </header>
    </TooltipProvider>
  );
}

/** Opens the command menu. A 28px field. */
function SearchButton({ onClick }: { onClick?: () => void }) {
  return (
    <SidebarTip label="Search or jump to…">
      <button
        type="button"
        onClick={onClick}
        aria-haspopup="dialog"
        aria-keyshortcuts="Meta+K"
        className="mb-2 flex h-7 w-full shrink-0 items-center gap-2 rounded-lg border bg-background px-2 text-left text-faint transition-colors outline-none hover:border-input focus-visible:ring-2 focus-visible:ring-ring lg:collapsed:justify-center lg:collapsed:border-transparent lg:collapsed:bg-transparent lg:collapsed:px-0"
      >
        <Search aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate lg:collapsed:sr-only">Search or jump to…</span>
        <kbd aria-hidden className="rounded-sm border px-1 font-sans text-tag text-muted-foreground lg:collapsed:hidden">
          ⌘K
        </kbd>
      </button>
    </SidebarTip>
  );
}

/** The sidebar's own control at its foot: collapse to icons, or expand. From 1024px. */
function CollapseButton() {
  const shell = useSidebar();
  if (!shell) return null;
  const label = shell.collapsed ? "Expand sidebar" : "Collapse sidebar";
  const Icon = shell.collapsed ? PanelLeftOpen : PanelLeftClose;
  return (
    <SidebarTip label={label} always>
      <button
        type="button"
        onClick={shell.toggleCollapsed}
        aria-label={label}
        aria-keyshortcuts="["
        className="flex size-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors outline-none hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-lg:hidden"
      >
        <Icon aria-hidden className="size-4" />
      </button>
    </SidebarTip>
  );
}

/**
 * A tooltip for an item of the collapsed sidebar, whose words are hidden.
 * `always`: also while it is expanded, for a control with no words of its own.
 */
function SidebarTip({ label, always = false, children }: { label: string; always?: boolean; children: ReactElement }) {
  const shell = useSidebar();
  const collapsed = shell?.collapsed ?? false;
  return (
    <Tooltip disabled={!always && !collapsed}>
      <TooltipTrigger render={children} />
      <TooltipContent side="right" className={cn(!always && "max-lg:hidden")}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

type Section = { label: string; icon: LucideIcon; href: string; current: boolean; trailing?: ReactNode };

/** The current team's sections, from the URL, with their counts; none outside a team. */
function Sections() {
  const { teamId } = useParams<{ teamId?: string }>();
  const pathname = usePathname();
  const counts = useCounts(teamId);
  if (!teamId) return <nav aria-label="Main" className="flex-1" />;

  const base = `/teams/${teamId}`;
  const servers =
    counts && (counts.failed > 0 ? "Failed" : counts.unreachable > 0 ? "Unreachable" : undefined);
  const sections: Section[] = [
    // The team's own page: current there only, not under its other sections.
    { label: "Overview", icon: LayoutDashboard, href: base, current: pathname === base },
    {
      label: "Instances",
      icon: Boxes,
      href: `${base}/instances`,
      current: inSection(pathname, `${base}/instances`),
      trailing: counts && <Count value={counts.instances} />,
    },
    {
      label: "Servers",
      icon: Server,
      href: `${base}/servers`,
      current: inSection(pathname, `${base}/servers`),
      trailing: counts && (
        <>
          {servers && <StatusGlyph status={servers} />}
          <Count value={counts.servers} />
        </>
      ),
    },
    { label: "Activity", icon: Activity, href: `${base}/activity`, current: inSection(pathname, `${base}/activity`) },
  ];
  // The team record: its first tab, and every tab under /settings.
  const settings: Section = {
    label: "Settings",
    icon: Settings,
    href: `${base}/settings/general`,
    current: inSection(pathname, `${base}/settings`),
  };

  return (
    <nav aria-label="Main" className="flex min-h-0 flex-1 flex-col gap-px overflow-y-auto">
      {sections.map((section) => (
        <Item key={section.label} {...section} />
      ))}
      <div className="mt-auto pt-2">
        <Item {...settings} />
      </div>
    </nav>
  );
}

/** A section: 28px, its icon and its words. The current one has the Selected surface and an indigo marker. */
function Item({ label, icon: Icon, href, current, trailing }: Section) {
  return (
    <SidebarTip label={label}>
      <Link
        href={href}
        aria-current={current ? "page" : undefined}
        className={cn(
          "relative flex h-7 shrink-0 items-center gap-2 rounded-lg px-2 text-muted-foreground transition-colors hover:bg-hover hover:text-foreground lg:collapsed:justify-center lg:collapsed:px-0",
          current &&
            "bg-selected font-medium text-foreground before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:rounded-full before:bg-primary hover:bg-selected",
        )}
      >
        <Icon aria-hidden className="size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate lg:collapsed:sr-only">{label}</span>
        {trailing && <span className="flex items-center gap-1.5 lg:collapsed:hidden">{trailing}</span>}
      </Link>
    </SidebarTip>
  );
}

function Count({ value }: { value: number }) {
  return <span className="text-xs text-muted-foreground tabular-nums">{value}</span>;
}

function inSection(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export type SidebarCounts = { instances: number; servers: number; failed: number; unreachable: number };

/**
 * The team's counts for the sidebar, from the list endpoints' totals (one row
 * each). Loaded again when the team's stream says an instance or a server
 * changed, and after a reconnect.
 */
function useCounts(teamId: string | undefined): SidebarCounts | undefined {
  const [counts, setCounts] = useState<SidebarCounts & { teamId: string }>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const load = useCallback(async () => {
    if (!teamId) return;
    const path = { teamId };
    const answers = await Promise.all([
      api.GET("/teams/{teamId}/instances", { params: { path, query: { limit: 1 } } }),
      api.GET("/teams/{teamId}/servers", { params: { path, query: { limit: 1 } } }),
      api.GET("/teams/{teamId}/servers", { params: { path, query: { limit: 1, status: "failed" } } }),
      api.GET("/teams/{teamId}/servers", { params: { path, query: { limit: 1, status: "unreachable" } } }),
    ]).catch(() => undefined);
    if (!answers || answers.some(({ response }) => !response.ok)) return;
    const [instances, servers, failed, unreachable] = answers.map(({ response }) => totalOf(response));
    setCounts({ teamId, instances, servers, failed, unreachable });
  }, [teamId]);

  useEffect(() => {
    if (!teamId) return;
    const first = setTimeout(load); // after the effect, not inside it
    return () => clearTimeout(first);
  }, [teamId, load]);
  useEffect(() => () => clearTimeout(timer.current), []);

  useLiveEvents((event) => {
    const relevant =
      event.type === "reset" ||
      (event.type === "changed" && (event.kind === "instance" || event.kind === "server")) ||
      (event.type === "activity" && /^(instance|server)\./.test(event.activity.kind));
    if (!relevant) return;
    // One load for a burst of events.
    clearTimeout(timer.current);
    timer.current = setTimeout(load, 300);
  });

  return counts?.teamId === teamId ? counts : undefined;
}
