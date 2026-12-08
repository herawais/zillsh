import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { SectionSkeleton } from "@/components/kit/page-skeleton";
import { ProjectBackups } from "@/components/project-backups";
import { serverApi } from "@/lib/api/client";
import { formatBytes, formatMoment } from "@/lib/format";
import { getProject } from "@/lib/project";

export const metadata: Metadata = { title: "Backups" };

type Params = Pick<PageProps<"/teams/[teamId]/projects/[projectId]/backups">, "params">;

export default function BackupsPage({ params }: Params) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <Backups params={params} />
    </Suspense>
  );
}

async function Backups({ params }: Params) {
  const { teamId, projectId } = await params;
  const project = await getProject(teamId, projectId);
  const client = serverApi((await cookies()).toString());
  const base = `/teams/${teamId}/projects/${projectId}`;
  // The API lists backups by instance: the project's are those of its branches' instances.
  const instances = project.branches.flatMap((branch) =>
    branch.instance ? [{ id: branch.instance.id, branch: branch.name }] : [],
  );
  const lists = await Promise.all(
    instances.map(async (instance) => {
      const { data = [] } = await client.GET("/teams/{teamId}/backups", {
        params: { path: { teamId }, query: { instanceId: instance.id } },
      });
      return data.map((backup) => ({ backup, instance }));
    }),
  );
  const size = (bytes: number | null) => (bytes === null ? "–" : formatBytes(bytes));

  return (
    <ProjectBackups
      backups={lists
        .flat()
        .sort((a, b) => b.backup.createdAt.localeCompare(a.backup.createdAt))
        .map(({ backup, instance }) => ({
          id: backup.id,
          href: `${base}/instances/${instance.id}`,
          branch: instance.branch,
          kind: backup.kind,
          status: backup.status,
          when: formatMoment(backup.createdAt),
          database: size(backup.databaseBytes),
          files: size(backup.filestoreBytes),
        }))}
    />
  );
}
