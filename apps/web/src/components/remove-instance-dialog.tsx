"use client";

import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { ConfirmDialog } from "@/components/kit/confirm-dialog";
import { api } from "@/lib/api/client";
import { orThrow } from "@/lib/api/error-message";

/**
 * Removes an instance from its server, with its database, files, repositories
 * and updates. A production instance asks for its name, typed, and sends it as
 * `confirmName`. Opened from the record's "⋯" menu or its danger zone; once
 * queued, the Instances list opens.
 */
export function RemoveInstanceDialog({
  teamId,
  instance,
  trigger,
  open,
  onOpenChange,
}: {
  teamId: string;
  instance: { id: string; name: string; production: boolean };
  trigger?: ReactNode;
  open?: boolean;
  onOpenChange?(open: boolean): void;
}) {
  const router = useRouter();
  return (
    <ConfirmDialog
      title={`Remove ${instance.name}?`}
      description={
        instance.production
          ? `${instance.name} is a production instance. Its database, files and site are deleted from its server, with its repositories and updates. Its backups stay in the team's storage.`
          : `Its database, files and site are deleted from its server, with its repositories and updates. Its backups stay in the team's storage.`
      }
      confirmLabel="Remove instance"
      destructive
      typeToConfirm={instance.production ? instance.name : undefined}
      trigger={trigger}
      open={open}
      onOpenChange={onOpenChange}
      onConfirm={async () => {
        await orThrow(
          api.DELETE("/teams/{teamId}/instances/{instanceId}", {
            params: { path: { teamId, instanceId: instance.id } },
            body: instance.production ? { confirmName: instance.name } : {},
          }),
        );
        router.push(`/teams/${teamId}/instances`);
        router.refresh();
      }}
    />
  );
}
