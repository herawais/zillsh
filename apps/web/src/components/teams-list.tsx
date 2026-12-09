"use client";

import { DataList } from "@/components/kit/data-list";
import { ListToolbar } from "@/components/kit/list-toolbar";
import { useListParam } from "@/components/kit/pager";
import type { components } from "@/lib/api/schema";

type Team = Pick<components["schemas"]["TeamDto"], "id" | "name" | "role" | "baseDomain">;

const roleWords: Record<Team["role"], string> = { owner: "Owner", admin: "Admin", developer: "Developer" };

/**
 * A page of the user's teams, by name: search by name (the API does, through
 * ?q=), page through them, open one or its settings.
 */
export function TeamsList({
  teams,
  total,
  searching,
}: {
  teams: Team[];
  /** All the teams the search matches, on every page. */
  total: number;
  searching: boolean;
}) {
  const [query, setQuery] = useListParam("q", 300);
  const href = (team: Team) => `/teams/${team.id}`;

  return (
    <>
      <ListToolbar
        search={{ placeholder: "Search teams", value: query, onChange: setQuery }}
        pager={{ total }}
      />
      <DataList
        columns={[
          { header: "Name", cell: (team) => team.name },
          { header: "Your role", cell: (team) => roleWords[team.role] },
          {
            header: "Base domain",
            cell: (team) =>
              team.baseDomain ? (
                <span className="font-mono text-[13px] text-secondary-foreground">{team.baseDomain}</span>
              ) : (
                <span className="text-muted-foreground">Not set</span>
              ),
          },
        ]}
        rows={teams}
        rowKey={(team) => team.id}
        rowLabel={(team) => team.name}
        rowHref={href}
        rowMenu={(team) => [
          { label: "Open", href: href(team) },
          { label: "Settings", href: `${href(team)}/settings/general` },
        ]}
        empty={
          searching
            ? "No teams match the search."
            : "You are not in a team yet. Create your first team, or ask a teammate for an invite link."
        }
      />
    </>
  );
}
