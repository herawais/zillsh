import type { Metadata } from "next";
import { Suspense } from "react";
import { InstanceBackups } from "@/components/instance-backups";
import { SectionSkeleton } from "@/components/kit/page-skeleton";
import { getTeam } from "@/lib/current-user";

export const metadata: Metadata = { title: "Instance backups" };

type Props = Pick<PageProps<"/teams/[teamId]/projects/[projectId]/instances/[instanceId]/backups">, "params" | "searchParams">;

export default function BackupsPage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <Backups params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Backups({ params, searchParams }: Props) {
  const [{ teamId, projectId, instanceId }, query] = await Promise.all([params, searchParams]);
  const team = await getTeam(teamId);
  return (
    <InstanceBackups teamId={teamId} projectId={projectId} instanceId={instanceId} role={team.role} query={query} />
  );
}
