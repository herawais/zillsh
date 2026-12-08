"use client";

import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { ConfirmDialog } from "@/components/kit/confirm-dialog";
import { api } from "@/lib/api/client";
import { orThrow } from "@/lib/api/error-message";
import type { Stage } from "@/lib/roles";

/**
 * Asks before removing a branch and its instance, then opens the project. The
 * same dialog for the instance's "⋯" menu and its danger zone. Removing
 * production asks to type the branch's name first, as T-027 does.
 */
export function RemoveBranchDialog({
  teamId,
  projectId,
  branch,
  stage,
  trigger,
  open,
  onOpenChange,
}: {
  teamId: string;
  projectId: string;
  branch: string;
  stage: Stage;
  trigger?: ReactNode;
  open?: boolean;
  onOpenChange?(open: boolean): void;
}) {
  const router = useRouter();
  const production = stage === "production";
  return (
    <ConfirmDialog
      title={`Remove ${branch}?`}
      description={
        production
          ? "This removes the production instance from its server, with its database and files. It cannot be undone."
          : "This removes the branch's instance from its server, with its database and files."
      }
      confirmLabel="Remove branch"
      destructive
      typeToConfirm={production ? branch : undefined}
      trigger={trigger}
      open={open}
      onOpenChange={onOpenChange}
      onConfirm={async () => {
        await orThrow(
          api.DELETE("/teams/{teamId}/projects/{projectId}/branches/{branch}", {
            params: { path: { teamId, projectId, branch } },
          }),
        );
        router.push(`/teams/${teamId}/projects/${projectId}`);
        router.refresh();
      }}
    />
  );
}
