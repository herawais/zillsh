import type { Metadata } from "next";
import { Suspense } from "react";
import { InstanceLog } from "@/components/instance-log";
import { SectionSkeleton } from "@/components/kit/page-skeleton";
import { Supported } from "@/components/supported";
import { inCluster } from "@/lib/cluster";
import { getInstance } from "@/lib/instance";

export const metadata: Metadata = { title: "Instance logs" };

type Props = Pick<PageProps<"/teams/[teamId]/instances/[instanceId]/logs">, "params">;

// Odoo's log, asked anew every 2 seconds while this tab is open.
export default function LogsPage({ params }: Props) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <Supported params={params} feature="logs">
        <Logs params={params} />
      </Supported>
    </Suspense>
  );
}

async function Logs({ params }: Props) {
  const { teamId, instanceId } = await params;
  const instance = await getInstance(teamId, instanceId);
  return <InstanceLog teamId={teamId} instanceId={instanceId} cluster={inCluster(instance)} />;
}
