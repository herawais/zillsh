"use client";

import { useState } from "react";
import { DataList } from "@/components/kit/data-list";
import { ListToolbar } from "@/components/kit/list-toolbar";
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

/** The team's projects: search by name or repository, filter by Odoo version, open one, or remove it. */
export function ProjectsList({
  teamId,
  projects,
  canManage,
}: {
  teamId: string;
  projects: ProjectRow[];
  canManage: boolean;
}) {
  const [query, setQuery] = useState("");
  const [version, setVersion] = useState<OdooVersion | "all">("all");
  const [removing, setRemoving] = useState<ProjectRow | null>(null);

  const needle = query.trim().toLowerCase();
  const shown = projects.filter(
    (project) =>
      (version === "all" || project.odooVersion === version) &&
      `${project.name} ${project.gitUrl}`.toLowerCase().includes(needle),
  );
  const href = (project: ProjectRow) => `/teams/${teamId}/projects/${project.id}`;

  return (
    <>
      <ListToolbar
        search={{ placeholder: "Search projects", value: query, onChange: setQuery }}
        filters={
          <NativeSelect
            aria-label="Odoo version"
            value={version}
            onChange={(event) => setVersion(event.target.value as OdooVersion | "all")}
          >
            <NativeSelectOption value="all">All versions</NativeSelectOption>
            {odooVersions.map((value) => (
              <NativeSelectOption key={value} value={value}>
                Odoo {value}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        }
        count={`${shown.length} ${shown.length === 1 ? "project" : "projects"}`}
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
        rows={shown}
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
        empty={projects.length === 0 ? "No projects yet." : "No projects match the search."}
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
