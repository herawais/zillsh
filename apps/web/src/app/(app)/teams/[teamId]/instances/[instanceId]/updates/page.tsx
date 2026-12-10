import type { Metadata } from "next";
import { Suspense } from "react";
import { InstanceUpdates } from "@/components/instance-updates";
import { SectionSkeleton } from "@/components/kit/page-skeleton";

export const metadata: Metadata = { title: "Instance updates" };

type Props = Pick<PageProps<"/teams/[teamId]/instances/[instanceId]/updates">, "params" | "searchParams">;

export default function UpdatesPage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <Updates params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Updates({ params, searchParams }: Props) {
  const [{ teamId, instanceId }, query] = await Promise.all([params, searchParams]);
  return <InstanceUpdates teamId={teamId} instanceId={instanceId} query={query} />;
}
