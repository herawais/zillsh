import { cookies } from "next/headers";
import { BackupsList } from "@/components/backups-list";
import { serverApi } from "@/lib/api/client";
import { formatBytes, formatMoment } from "@/lib/format";
import { getInstance } from "@/lib/instance";
import { canBackUp, canRestore, type Role } from "@/lib/roles";

/**
 * An instance's Backups tab: its backups, newest first, to download and restore
 * by role. "Back up now" is in the record's "⋯" menu, and on its Overview.
 */
export async function InstanceBackups({
  teamId,
  projectId,
  instanceId,
  role,
}: {
  teamId: string;
  projectId: string;
  instanceId: string;
  role: Role;
}) {
  const instance = await getInstance(teamId, projectId, instanceId);
  const { data: backups = [] } = await serverApi((await cookies()).toString()).GET("/teams/{teamId}/backups", {
    params: { path: { teamId }, query: { instanceId } },
  });
  const size = (bytes: number | null) => (bytes == null ? "–" : formatBytes(bytes));

  return (
    <BackupsList
      teamId={teamId}
      instance={{ id: instance.id, hostname: instance.hostname }}
      backups={backups.map((backup) => ({
        ...backup,
        label: formatMoment(backup.createdAt),
        database: size(backup.databaseBytes),
        files: size(backup.filestoreBytes),
      }))}
      canDownload={canBackUp(role)}
      canRestore={canRestore(role)}
    />
  );
}
