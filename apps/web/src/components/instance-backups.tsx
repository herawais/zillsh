import { cookies } from "next/headers";
import { BackupsList } from "@/components/backups-list";
import { statusWords } from "@/components/kit/status-pill";
import { serverApi } from "@/lib/api/client";
import { formatBytes, formatMoment } from "@/lib/format";
import { getInstance } from "@/lib/instance";
import { pageOf, totalOf } from "@/lib/paging";
import { canBackUp, canRestore, type Role } from "@/lib/roles";

/** One value of a search parameter. */
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/**
 * An instance's Backups tab: a page of its backups, newest first, filtered by
 * status on the server, to download and restore by role. "Back up now" is in
 * the record's "⋯" menu, and on its Overview.
 */
export async function InstanceBackups({
  teamId,
  projectId,
  instanceId,
  role,
  query,
}: {
  teamId: string;
  projectId: string;
  instanceId: string;
  role: Role;
  /** The page's ?page=, ?q= and ?status=. */
  query: Record<string, string | string[] | undefined>;
}) {
  const instance = await getInstance(teamId, projectId, instanceId);
  const { offset, limit } = pageOf(query.page);
  const search = one(query.q)?.trim() || undefined;
  // Only the API's statuses; anything else lists them all.
  const statuses = Object.keys(statusWords.backup) as (keyof typeof statusWords.backup)[];
  const wanted = statuses.find((known) => known === one(query.status));
  const { data: backups, response } = await serverApi((await cookies()).toString()).GET("/teams/{teamId}/backups", {
    params: { path: { teamId }, query: { instanceId, limit, offset, q: search, status: wanted } },
  });
  if (!backups) throw new Error(`GET backups answered ${response.status}`);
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
      total={totalOf(response)}
      searching={search !== undefined || wanted !== undefined}
      canDownload={canBackUp(role)}
      canRestore={canRestore(role)}
    />
  );
}
