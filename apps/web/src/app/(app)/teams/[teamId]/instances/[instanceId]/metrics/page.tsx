import type { Metadata } from "next";
import { Suspense } from "react";
import { PageContent } from "@/components/kit/page-content";
import { SectionSkeleton } from "@/components/kit/page-skeleton";
import { InstanceMetrics } from "@/components/metrics";

export const metadata: Metadata = { title: "Instance metrics" };

type Props = Pick<PageProps<"/teams/[teamId]/instances/[instanceId]/metrics">, "params">;

export default function MetricsPage({ params }: Props) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <Metrics params={params} />
    </Suspense>
  );
}

async function Metrics({ params }: Props) {
  const { teamId, instanceId } = await params;
  return (
    <PageContent>
      <InstanceMetrics teamId={teamId} instanceId={instanceId} />
    </PageContent>
  );
}
