import { cookies } from "next/headers";
import { AutoRefresh } from "@/components/auto-refresh";
import { BackUpNow, DownloadBackup, RestoreBackup } from "@/components/backup-controls";
import { RunStatus } from "@/components/status";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { serverApi } from "@/lib/api/client";
import type { Role } from "@/lib/roles";

function size(bytes: number | null) {
  if (bytes == null) return "–";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

// Rendered on the server: in UTC, said so, rather than in the server's own zone.
const when = (iso: string) =>
  `${new Date(iso).toLocaleString("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC`;

/**
 * An instance's backups, with "Back up now" and "Download" for owners and admins,
 * and "Restore" for owners. A section of its own on the instance page.
 */
export async function InstanceBackups({
  teamId,
  projectId,
  branch,
  instance,
  role,
}: {
  teamId: string;
  projectId: string;
  branch: string;
  instance: { id: string; hostname: string; status: string };
  role: Role;
}) {
  const { data: backups = [] } = await serverApi((await cookies()).toString()).GET("/teams/{teamId}/backups", {
    params: { path: { teamId }, query: { instanceId: instance.id } },
  });
  const canBackUp = role !== "developer";
  const canRestore = role === "owner";
  // A backup or a restore changes things on its own: show it as it happens.
  const changing =
    instance.status === "deploying" || backups.some((b) => b.status === "queued" || b.status === "running");

  return (
    <section aria-labelledby="backups-heading" className="space-y-4">
      {changing && <AutoRefresh every={2000} />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="backups-heading" className="text-lg font-semibold">
          Backups
        </h2>
        {canBackUp && <BackUpNow teamId={teamId} projectId={projectId} branch={branch} />}
      </div>
      {backups.length === 0 ? (
        <p className="text-sm text-muted-foreground">No backups yet.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Time</TableHead>
              <TableHead>Kind</TableHead>
              <TableHead>Database</TableHead>
              <TableHead>Files</TableHead>
              <TableHead>Status</TableHead>
              {canBackUp && (
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {backups.map((backup) => {
              const label = when(backup.createdAt);
              return (
                <TableRow key={backup.id}>
                  <TableCell>{label}</TableCell>
                  <TableCell>{backup.kind === "manual" ? "Manual" : "Scheduled"}</TableCell>
                  <TableCell>{size(backup.databaseBytes)}</TableCell>
                  <TableCell>{size(backup.filestoreBytes)}</TableCell>
                  <TableCell>
                    <RunStatus status={backup.status} />
                  </TableCell>
                  {canBackUp && (
                    <TableCell className="text-right">
                      {backup.status === "success" && (
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <DownloadBackup teamId={teamId} backupId={backup.id} label={label} />
                          {canRestore && (
                            <RestoreBackup teamId={teamId} backupId={backup.id} instance={instance} label={label} />
                          )}
                        </div>
                      )}
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </section>
  );
}
