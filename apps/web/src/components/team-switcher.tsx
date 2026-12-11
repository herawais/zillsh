"use client";

import { Check, ChevronsUpDown, Plus, Users } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect } from "react";
import { ZillshMark } from "@/components/kit/zillsh-mark";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuLinkItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useHydrated } from "@/hooks/use-hydrated";
import { rememberTeam } from "@/lib/last-team";

/**
 * The sidebar's team switcher, at its top: Zillsh's mark and the current team's
 * name, or "Zillsh" outside a team. The current team comes from the URL; it is
 * remembered as the team used last, which / opens.
 */
export function TeamSwitcher({ teams }: { teams: { id: string; name: string }[] }) {
  const { teamId } = useParams<{ teamId?: string }>();
  const hydrated = useHydrated();
  const current = teams.find((team) => team.id === teamId);
  const currentId = current?.id;

  useEffect(() => {
    if (currentId) rememberTeam(currentId);
  }, [currentId]);

  return (
    <DropdownMenu>
      {/* Disabled until hydrated, so an early click is not silently lost. */}
      <DropdownMenuTrigger
        className="flex h-8 w-full min-w-0 items-center gap-2 rounded-lg px-1.5 text-left font-medium text-foreground transition-colors outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none aria-expanded:bg-hover lg:collapsed:justify-center lg:collapsed:px-0"
        disabled={!hydrated}
      >
        <ZillshMark />
        <span className="min-w-0 flex-1 truncate lg:collapsed:sr-only">
          {current ? (
            <>
              <span className="sr-only">Team</span> {current.name}
            </>
          ) : (
            <>
              Zillsh<span className="sr-only">, choose a team</span>
            </>
          )}
        </span>
        <ChevronsUpDown aria-hidden className="size-3.5 shrink-0 text-muted-foreground lg:collapsed:hidden" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Teams</DropdownMenuLabel>
          {teams.map((team) => (
            <DropdownMenuLinkItem
              key={team.id}
              render={<Link href={`/teams/${team.id}`} />}
              aria-current={team.id === current?.id || undefined}
            >
              <span className="truncate">{team.name}</span>
              {team.id === current?.id && <Check className="ml-auto" />}
            </DropdownMenuLinkItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLinkItem render={<Link href="/teams" />}>
          <Users />
          All teams
        </DropdownMenuLinkItem>
        <DropdownMenuLinkItem render={<Link href="/teams/new" />}>
          <Plus />
          New team
        </DropdownMenuLinkItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
