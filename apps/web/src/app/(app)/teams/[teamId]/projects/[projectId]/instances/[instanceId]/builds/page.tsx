import type { Metadata } from "next";
import { Suspense } from "react";
import { InstanceBuilds } from "@/components/instance-builds";
import { SectionSkeleton } from "@/components/kit/page-skeleton";

export const metadata: Metadata = { title: "Instance builds" };

type Props = Pick<PageProps<"/teams/[teamId]/projects/[projectId]/instances/[instanceId]/builds">, "params">;

export default function BuildsPage({ params }: Props) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <Builds params={params} />
    </Suspense>
  );
}

async function Builds({ params }: Props) {
  const { teamId, projectId, instanceId } = await params;
  return <InstanceBuilds teamId={teamId} projectId={projectId} instanceId={instanceId} />;
}
