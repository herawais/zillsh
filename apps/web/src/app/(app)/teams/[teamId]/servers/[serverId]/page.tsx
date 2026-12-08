import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/kit/page-skeleton";
import { ServerView } from "@/components/server-view";
import { serverApi } from "@/lib/api/client";
import { getTeam } from "@/lib/current-user";
import { canManageServers } from "@/lib/roles";

export const metadata: Metadata = { title: "Server" };

export default function ServerPage({ params }: PageProps<"/teams/[teamId]/servers/[serverId]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Server params={params} />
    </Suspense>
  );
}

async function Server({ params }: Pick<PageProps<"/teams/[teamId]/servers/[serverId]">, "params">) {
  const { teamId, serverId } = await params;
  const team = await getTeam(teamId);
  const client = serverApi((await cookies()).toString());
  const path = { teamId, serverId };
  const { data: server, response } = await client.GET("/teams/{teamId}/servers/{serverId}", {
    params: { path },
  });
  if (response.status === 400 || response.status === 404) notFound();
  if (!server) throw new Error(`GET server answered ${response.status}`);

  const runId = server.latestRun?.id;
  const run = runId
    ? (
        await client.GET("/teams/{teamId}/servers/{serverId}/runs/{runId}", {
          params: { path: { ...path, runId }, query: { logOffset: 0 } },
        })
      ).data
    : undefined;

  return (
    <ServerView
      team={{ id: teamId, name: team.name }}
      initialServer={server}
      initialRun={run ?? null}
      canManage={canManageServers(team.role)}
    />
  );
}
