import type { Metadata } from "next";
import { Suspense } from "react";
import { PageContent } from "@/components/kit/page-content";
import { SectionSkeleton } from "@/components/kit/page-skeleton";
import { InstanceMetrics } from "@/components/metrics";
import { Supported } from "@/components/supported";
import { getInstance } from "@/lib/instance";

export const metadata: Metadata = { title: "Instance metrics" };

type Props = Pick<PageProps<"/teams/[teamId]/instances/[instanceId]/metrics">, "params">;

export default function MetricsPage({ params }: Props) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <Supported params={params} feature="metrics">
        <Metrics params={params} />
      </Supported>
    </Suspense>
  );
}

async function Metrics({ params }: Props) {
  const { teamId, instanceId } = await params;
  const { metricsAvailable } = await getInstance(teamId, instanceId);
  return (
    <PageContent>
      <InstanceMetrics teamId={teamId} instanceId={instanceId} available={metricsAvailable} />
    </PageContent>
  );
}
