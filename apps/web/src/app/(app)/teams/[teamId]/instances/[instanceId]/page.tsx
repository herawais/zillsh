import type { Metadata } from "next";
import { Suspense } from "react";
import { InstanceOverview } from "@/components/instance-overview";
import { SectionSkeleton } from "@/components/kit/page-skeleton";

export const metadata: Metadata = { title: "Instance" };

type Props = Pick<PageProps<"/teams/[teamId]/instances/[instanceId]">, "params">;

// The instance's first tab: what it is, its last update and backup, CPU and RAM,
// its repositories and its activity.
export default function OverviewPage({ params }: Props) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <Overview params={params} />
    </Suspense>
  );
}

async function Overview({ params }: Props) {
  const { teamId, instanceId } = await params;
  return <InstanceOverview teamId={teamId} instanceId={instanceId} />;
}
