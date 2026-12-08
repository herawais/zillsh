import type { Metadata } from "next";
import { Suspense } from "react";
import { InstanceBuilds } from "@/components/instance-builds";
import { SectionSkeleton } from "@/components/kit/page-skeleton";

export const metadata: Metadata = { title: "Instance builds" };

type Props = Pick<PageProps<"/teams/[teamId]/projects/[projectId]/instances/[instanceId]/builds">, "params" | "searchParams">;

export default function BuildsPage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <Builds params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Builds({ params, searchParams }: Props) {
  const [{ teamId, projectId, instanceId }, query] = await Promise.all([params, searchParams]);
  return <InstanceBuilds teamId={teamId} projectId={projectId} instanceId={instanceId} query={query} />;
}
