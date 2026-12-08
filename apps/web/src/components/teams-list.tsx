"use client";

import { useState } from "react";
import { DataList } from "@/components/kit/data-list";
import { ListToolbar } from "@/components/kit/list-toolbar";
import type { components } from "@/lib/api/schema";

type Team = Pick<components["schemas"]["TeamDto"], "id" | "name" | "role" | "baseDomain">;

const roleWords: Record<Team["role"], string> = { owner: "Owner", admin: "Admin", developer: "Developer" };

/** The user's teams: search by name, open one or its settings. */
export function TeamsList({ teams }: { teams: Team[] }) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const shown = teams.filter((team) => team.name.toLowerCase().includes(needle));
  const href = (team: Team) => `/teams/${team.id}`;

  return (
    <>
      <ListToolbar
        search={{ placeholder: "Search teams", value: query, onChange: setQuery }}
        count={`${shown.length} ${shown.length === 1 ? "team" : "teams"}`}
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
        rows={shown}
        rowKey={(team) => team.id}
        rowLabel={(team) => team.name}
        rowHref={href}
        rowMenu={(team) => [
          { label: "Open", href: href(team) },
          { label: "Settings", href: `${href(team)}/settings/general` },
        ]}
        empty={
          teams.length === 0
            ? "You are not in a team yet. Create your first team, or ask a teammate for an invite link."
            : "No teams match the search."
        }
      />
    </>
  );
}
