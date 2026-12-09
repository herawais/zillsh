import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/kit/page-skeleton";
import { ServerRuns } from "@/components/server-runs";
import { ServerView } from "@/components/server-view";
import { serverApi } from "@/lib/api/client";
import { getTeam } from "@/lib/current-user";
import { duration, timeAgo } from "@/lib/format";
import { pageOf, totalOf } from "@/lib/paging";
import { requestTime } from "@/lib/request-time";
import { canManageServers } from "@/lib/roles";

export const metadata: Metadata = { title: "Server" };

type Props = Pick<PageProps<"/teams/[teamId]/servers/[serverId]">, "params" | "searchParams">;

export default function ServerPage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Server params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Server({ params, searchParams }: Props) {
  const [{ teamId, serverId }, { page, q }] = await Promise.all([params, searchParams]);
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

  // Its runs, a page at a time, searched by playbook on the server.
  const { offset, limit } = pageOf(page);
  const search = (Array.isArray(q) ? q[0] : q)?.trim() || undefined;
  const runs = await client.GET("/teams/{teamId}/servers/{serverId}/runs", {
    params: { path, query: { limit, offset, q: search } },
  });
  const now = await requestTime();

  return (
    <ServerView
      team={{ id: teamId, name: team.name }}
      initialServer={server}
      initialRun={run ?? null}
      runs={
        <ServerRuns
          runs={(runs.data ?? []).map((one) => ({
            id: one.id,
            playbook: one.playbook,
            status: one.status,
            started: timeAgo(one.startedAt ?? one.createdAt, now),
            took: one.startedAt && one.finishedAt ? duration(one.startedAt, one.finishedAt) : null,
          }))}
          total={totalOf(runs.response)}
          searching={search !== undefined}
        />
      }
      canManage={canManageServers(team.role)}
    />
  );
}
