import type { Metadata } from "next";
import { Suspense } from "react";
import { InstanceLog } from "@/components/instance-log";
import { SectionSkeleton } from "@/components/kit/page-skeleton";

export const metadata: Metadata = { title: "Instance logs" };

type Props = Pick<PageProps<"/teams/[teamId]/projects/[projectId]/instances/[instanceId]/logs">, "params">;

// Odoo's log, asked anew every 2 seconds while this tab is open.
export default function LogsPage({ params }: Props) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <Logs params={params} />
    </Suspense>
  );
}

async function Logs({ params }: Props) {
  const { teamId, instanceId } = await params;
  return <InstanceLog teamId={teamId} instanceId={instanceId} />;
}
