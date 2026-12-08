import type { Metadata } from "next";
import { Suspense } from "react";
import { InstanceBackups } from "@/components/instance-backups";
import { SectionSkeleton } from "@/components/kit/page-skeleton";
import { getTeam } from "@/lib/current-user";

export const metadata: Metadata = { title: "Instance backups" };

type Props = Pick<PageProps<"/teams/[teamId]/projects/[projectId]/instances/[instanceId]/backups">, "params">;

export default function BackupsPage({ params }: Props) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <Backups params={params} />
    </Suspense>
  );
}

async function Backups({ params }: Props) {
  const { teamId, projectId, instanceId } = await params;
  const team = await getTeam(teamId);
  return <InstanceBackups teamId={teamId} projectId={projectId} instanceId={instanceId} role={team.role} />;
}
