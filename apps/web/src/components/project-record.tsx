"use client";

import { useState, type ReactNode } from "react";
import { DeployBranchDialog } from "@/components/deploy-controls";
import type { MenuItem } from "@/components/kit/actions-menu";
import { RecordPage } from "@/components/kit/record-page";
import { RemoveProjectDialog } from "@/components/remove-project-dialog";

/**
 * A project as a record: its header (Deploy a branch, then "⋯" with Settings
 * and, last, Remove project) and its tabs, Pipeline first and Settings last.
 * The open tab is `children`.
 */
export function ProjectRecord({
  team,
  project,
  canManage,
  children,
}: {
  team: { id: string; name: string };
  project: { id: string; name: string; gitUrl: string; odooVersion: string; serverName: string; branches: string[] };
  /** Owners and admins: deploy, and remove the project. */
  canManage: boolean;
  children: ReactNode;
}) {
  const [deploying, setDeploying] = useState(false);
  const [removing, setRemoving] = useState(false);
  const base = `/teams/${team.id}/projects/${project.id}`;

  const menu: MenuItem[] = [{ label: "Settings", href: `${base}/settings` }];
  if (canManage) menu.push({ label: "Remove project…", destructive: true, onClick: () => setRemoving(true) });

  return (
    <>
      <RecordPage
        header={{
          breadcrumb: [
            { label: team.name, href: `/teams/${team.id}` },
            { label: "Projects", href: `/teams/${team.id}/projects` },
            { label: project.name },
          ],
          title: project.name,
          meta: (
            <>
              <span className="font-mono [overflow-wrap:anywhere]">{project.gitUrl}</span>
              <span>Odoo {project.odooVersion}</span>
              <span>Server: {project.serverName}</span>
            </>
          ),
          actions: {
            primary: canManage ? { label: "Deploy a branch", onClick: () => setDeploying(true) } : undefined,
            menu,
          },
        }}
        tabs={[
          { label: "Pipeline", href: base },
          { label: "Builds", href: `${base}/builds` },
          { label: "Backups", href: `${base}/backups` },
          { label: "Activity", href: `${base}/activity` },
          { label: "Settings", href: `${base}/settings` },
        ]}
      >
        {children}
      </RecordPage>
      {canManage && (
        <>
          <DeployBranchDialog
            teamId={team.id}
            projectId={project.id}
            branches={project.branches}
            open={deploying}
            onOpenChange={setDeploying}
          />
          <RemoveProjectDialog teamId={team.id} project={project} open={removing} onOpenChange={setRemoving} />
        </>
      )}
    </>
  );
}
