import type { Metadata } from "next";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/kit/page-skeleton";
import { TeamOverview } from "@/components/team-overview";
import { getTeam } from "@/lib/current-user";
import { canManageInstances, canManageServers } from "@/lib/roles";

export const metadata: Metadata = { title: "Overview" };

type Props = Pick<PageProps<"/teams/[teamId]">, "params">;

// A team opens here: its dashboard (T-071), which loads and follows its data in the browser.
export default function OverviewPage({ params }: Props) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Overview params={params} />
    </Suspense>
  );
}

async function Overview({ params }: Props) {
  const { teamId } = await params;
  const team = await getTeam(teamId);
  return (
    <TeamOverview
      teamId={teamId}
      teamName={team.name}
      canAddServers={canManageServers(team.role)}
      canAddInstances={canManageInstances(team.role)}
    />
  );
}
