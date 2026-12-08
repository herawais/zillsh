import type { Metadata } from "next";
import { Suspense } from "react";
import { InstanceOverview } from "@/components/instance-overview";
import { SectionSkeleton } from "@/components/kit/page-skeleton";
import { getTeam } from "@/lib/current-user";

export const metadata: Metadata = { title: "Instance" };

type Props = Pick<PageProps<"/teams/[teamId]/projects/[projectId]/instances/[instanceId]">, "params">;

// The instance's first tab: its current build, resources, backups and activity.
export default function OverviewPage({ params }: Props) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <Overview params={params} />
    </Suspense>
  );
}

async function Overview({ params }: Props) {
  const { teamId, projectId, instanceId } = await params;
  const team = await getTeam(teamId);
  return <InstanceOverview teamId={teamId} projectId={projectId} instanceId={instanceId} role={team.role} />;
}
