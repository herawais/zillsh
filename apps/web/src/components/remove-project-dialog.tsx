"use client";

import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { ConfirmDialog } from "@/components/kit/confirm-dialog";
import { api } from "@/lib/api/client";
import { orThrow } from "@/lib/api/error-message";

/**
 * Asks for the project's name before removing it, then opens the projects list.
 * The same dialog for the projects list's row menu, the project's "⋯" menu and
 * its danger zone. The API refuses while branches still have instances, and
 * the dialog shows why.
 */
export function RemoveProjectDialog({
  teamId,
  project,
  trigger,
  open,
  onOpenChange,
}: {
  teamId: string;
  project: { id: string; name: string };
  trigger?: ReactNode;
  open?: boolean;
  onOpenChange?(open: boolean): void;
}) {
  const router = useRouter();
  return (
    <ConfirmDialog
      title={`Remove ${project.name}?`}
      description="Zillsh forgets the project, its builds and its deploy key. Remove its branches with instances first."
      confirmLabel="Remove project"
      destructive
      typeToConfirm={project.name}
      trigger={trigger}
      open={open}
      onOpenChange={onOpenChange}
      onConfirm={async () => {
        await orThrow(
          api.DELETE("/teams/{teamId}/projects/{projectId}", {
            params: { path: { teamId, projectId: project.id } },
          }),
        );
        router.push(`/teams/${teamId}/projects`);
        router.refresh();
      }}
    />
  );
}
