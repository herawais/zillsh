"use client";

import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { ConfirmDialog } from "@/components/kit/confirm-dialog";
import { api } from "@/lib/api/client";
import { orThrow } from "@/lib/api/error-message";

/**
 * Asks before deleting a server, then opens the servers list. The same dialog
 * for the list's row menu, the server's "⋯" menu and its danger zone.
 */
export function DeleteServerDialog({
  teamId,
  server,
  trigger,
  open,
  onOpenChange,
}: {
  teamId: string;
  server: { id: string; name: string };
  trigger?: ReactNode;
  open?: boolean;
  onOpenChange?(open: boolean): void;
}) {
  const router = useRouter();
  return (
    <ConfirmDialog
      title={`Delete ${server.name}?`}
      description="Zillsh forgets this server and its key. Nothing on the server itself changes: remove Zillsh's key from its authorized_keys yourself."
      confirmLabel="Delete server"
      destructive
      trigger={trigger}
      open={open}
      onOpenChange={onOpenChange}
      onConfirm={async () => {
        await orThrow(
          api.DELETE("/teams/{teamId}/servers/{serverId}", {
            params: { path: { teamId, serverId: server.id } },
          }),
        );
        router.push(`/teams/${teamId}/servers`);
        router.refresh();
      }}
    />
  );
}
