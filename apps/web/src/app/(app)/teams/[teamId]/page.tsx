import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { ListPage } from "@/components/kit/list-page";
import { PageSkeleton } from "@/components/kit/page-skeleton";
import { TeamOverview } from "@/components/team-overview";
import { serverApi } from "@/lib/api/client";
import { getTeam } from "@/lib/current-user";
import { requestTime } from "@/lib/request-time";
import { canManageProjects, canManageServers } from "@/lib/roles";

export const metadata: Metadata = { title: "Overview" };

type Props = Pick<PageProps<"/teams/[teamId]">, "params">;

// A team opens here: what needs attention, production, the servers and recent activity.
export default function OverviewPage({ params }: Props) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Overview params={params} />
    </Suspense>
  );
}

const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

async function Overview({ params }: Props) {
  const { teamId } = await params;
  const team = await getTeam(teamId);
  const [{ data: overview, response }, now] = await Promise.all([
    serverApi((await cookies()).toString()).GET("/teams/{teamId}/overview", { params: { path: { teamId } } }),
    requestTime(),
  ]);
  if (!overview) throw new Error(`GET overview answered ${response.status}`);

  return (
    <ListPage
      header={{
        breadcrumb: [{ label: "Teams", href: "/teams" }, { label: team.name }],
        title: team.name,
        meta: [
          counted(overview.counts.projects, "project", "projects"),
          counted(overview.counts.instances, "instance", "instances"),
          counted(overview.serversTotal, "server", "servers"),
        ].join(" · "),
      }}
    >
      <TeamOverview
        teamId={teamId}
        overview={overview}
        now={now}
        canAddServers={canManageServers(team.role)}
        canAddProjects={canManageProjects(team.role)}
      />
    </ListPage>
  );
}
