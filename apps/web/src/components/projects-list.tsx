"use client";

import { useState } from "react";
import { DataList } from "@/components/kit/data-list";
import { ListToolbar } from "@/components/kit/list-toolbar";
import { useListParam } from "@/components/kit/pager";
import { RemoveProjectDialog } from "@/components/remove-project-dialog";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type { components } from "@/lib/api/schema";

type OdooVersion = components["schemas"]["ProjectSummaryDto"]["odooVersion"];

/** A project as its row shows it, with its creation date formatted by the server. */
export type ProjectRow = {
  id: string;
  name: string;
  gitUrl: string;
  odooVersion: OdooVersion;
  server: string;
  branches: number | null;
  created: string;
};

const odooVersions: OdooVersion[] = ["19.0", "18.0", "17.0", "16.0"];

/**
 * A page of the team's projects, by name: search by name or repository and filter
 * by Odoo version (the API does, through ?q= and ?odooVersion=), page through
 * them, open one, or remove it.
 */
export function ProjectsList({
  teamId,
  projects,
  total,
  searching,
  canManage,
}: {
  teamId: string;
  projects: ProjectRow[];
  /** All the projects the search and filter match, on every page. */
  total: number;
  searching: boolean;
  canManage: boolean;
}) {
  const [query, setQuery] = useListParam("q", 300);
  const [version, setVersion] = useListParam("odooVersion");
  const [removing, setRemoving] = useState<ProjectRow | null>(null);
  const href = (project: ProjectRow) => `/teams/${teamId}/projects/${project.id}`;

  return (
    <>
      <ListToolbar
        search={{ placeholder: "Search projects", value: query, onChange: setQuery }}
        filters={
          <NativeSelect aria-label="Odoo version" value={version} onChange={(event) => setVersion(event.target.value)}>
            <NativeSelectOption value="">All versions</NativeSelectOption>
            {odooVersions.map((value) => (
              <NativeSelectOption key={value} value={value}>
                Odoo {value}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        }
        pager={{ total }}
      />
      <DataList
        columns={[
          { header: "Name", cell: (project) => project.name },
          {
            header: "Repository",
            cell: (project) => (
              <span className="font-mono text-[13px] text-secondary-foreground">{project.gitUrl}</span>
            ),
          },
          { header: "Odoo", cell: (project) => project.odooVersion },
          { header: "Server", cell: (project) => project.server },
          { header: "Branches", cell: (project) => project.branches ?? "–", align: "end" },
          { header: "Created", cell: (project) => project.created, align: "end" },
        ]}
        rows={projects}
        rowKey={(project) => project.id}
        rowLabel={(project) => project.name}
        rowHref={href}
        rowMenu={
          canManage
            ? (project) => [
                { label: "Settings", href: `${href(project)}/settings` },
                { label: "Remove project…", destructive: true, onClick: () => setRemoving(project) },
              ]
            : undefined
        }
        empty={searching ? "No projects match the search." : "No projects yet."}
      />
      {removing && (
        <RemoveProjectDialog
          key={removing.id}
          teamId={teamId}
          project={removing}
          open
          onOpenChange={(open) => !open && setRemoving(null)}
        />
      )}
    </>
  );
}
