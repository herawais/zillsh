"use client";

import { Check, ChevronDown, Plus } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Button } from "@/components/ui/button";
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

/** The header's team switcher. The current team comes from the URL. */
export function TeamSwitcher({ teams }: { teams: { id: string; name: string }[] }) {
  const { teamId } = useParams<{ teamId?: string }>();
  const hydrated = useHydrated();
  const current = teams.find((team) => team.id === teamId);

  return (
    <DropdownMenu>
      {/* Disabled until hydrated, so an early click is not silently lost. */}
      <DropdownMenuTrigger
        render={<Button variant="outline" className="h-8 max-w-56 gap-1.5 px-2.5 font-medium" />}
        disabled={!hydrated}
      >
        {current ? (
          <span className="truncate">
            <span className="sr-only">Team</span> {current.name}
          </span>
        ) : (
          "Choose a team"
        )}
        <ChevronDown />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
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
        <DropdownMenuLinkItem render={<Link href="/teams/new" />}>
          <Plus />
          Create team
        </DropdownMenuLinkItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
