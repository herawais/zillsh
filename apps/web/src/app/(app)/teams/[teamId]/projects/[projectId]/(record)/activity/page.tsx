import type { Metadata } from "next";
import { Suspense } from "react";
import { SectionSkeleton } from "@/components/kit/page-skeleton";
import { ActivityFeed } from "@/components/live/activity-feed";

export const metadata: Metadata = { title: "Activity" };

type Params = Pick<PageProps<"/teams/[teamId]/projects/[projectId]/activity">, "params">;

// The project's latest activity, live; "View all" opens the team's Activity filtered to it.
export default function ActivityPage({ params }: Params) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <Activity params={params} />
    </Suspense>
  );
}

async function Activity({ params }: Params) {
  const { teamId, projectId } = await params;
  return <ActivityFeed teamId={teamId} projectId={projectId} limit={25} />;
}
