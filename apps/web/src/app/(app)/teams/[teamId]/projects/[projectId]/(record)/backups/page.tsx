import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { SectionSkeleton } from "@/components/kit/page-skeleton";
import { statusWords } from "@/components/kit/status-pill";
import { ProjectBackups } from "@/components/project-backups";
import { serverApi } from "@/lib/api/client";
import { formatBytes, formatMoment } from "@/lib/format";
import { pageOf, totalOf } from "@/lib/paging";
import { getProject } from "@/lib/project";

export const metadata: Metadata = { title: "Backups" };

type Params = Pick<PageProps<"/teams/[teamId]/projects/[projectId]/backups">, "params" | "searchParams">;

export default function BackupsPage({ params, searchParams }: Params) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <Backups params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Backups({ params, searchParams }: Params) {
  const [{ teamId, projectId }, { page, q, status }] = await Promise.all([params, searchParams]);
  const { offset, limit } = pageOf(page);
  const search = (Array.isArray(q) ? q[0] : q)?.trim() || undefined;
  // Only the API's statuses; anything else lists them all.
  const statuses = Object.keys(statusWords.backup) as (keyof typeof statusWords.backup)[];
  const wanted = statuses.find((known) => known === (Array.isArray(status) ? status[0] : status));
  const [project, { data: backups, response }] = await Promise.all([
    getProject(teamId, projectId),
    serverApi((await cookies()).toString()).GET("/teams/{teamId}/backups", {
      params: { path: { teamId }, query: { projectId, limit, offset, q: search, status: wanted } },
    }),
  ]);
  if (!backups) throw new Error(`GET backups answered ${response.status}`);
  const base = `/teams/${teamId}/projects/${projectId}`;
  // A backup outlives its instance: one of a removed branch shows its host name and opens nothing.
  const branchOf = new Map(
    project.branches.flatMap((branch) => (branch.instance ? [[branch.instance.id, branch.name] as const] : [])),
  );
  const size = (bytes: number | null) => (bytes === null ? "–" : formatBytes(bytes));

  return (
    <ProjectBackups
      backups={backups.map((backup) => {
        const branch = backup.instanceId ? branchOf.get(backup.instanceId) : undefined;
        return {
          id: backup.id,
          href: branch ? `${base}/instances/${backup.instanceId}` : undefined,
          branch: branch ?? backup.hostname,
          kind: backup.kind,
          status: backup.status,
          when: formatMoment(backup.createdAt),
          database: size(backup.databaseBytes),
          files: size(backup.filestoreBytes),
        };
      })}
      total={totalOf(response)}
      searching={search !== undefined || wanted !== undefined}
    />
  );
}
