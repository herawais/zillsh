import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { ListPage } from "@/components/kit/list-page";
import { PageSkeleton } from "@/components/kit/page-skeleton";
import { ServersList } from "@/components/servers-list";
import { statusWords } from "@/components/kit/status-pill";
import { serverApi } from "@/lib/api/client";
import { getTeam } from "@/lib/current-user";
import { canManageServers } from "@/lib/roles";
import { pageOf, totalOf } from "@/lib/paging";
import { formatDate } from "@/lib/utils";

export const metadata: Metadata = { title: "Servers" };

type Props = Pick<PageProps<"/teams/[teamId]/servers">, "params" | "searchParams">;

export default function ServersPage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Servers params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Servers({ params, searchParams }: Props) {
  const [{ teamId }, { page, q, status }] = await Promise.all([params, searchParams]);
  const team = await getTeam(teamId);
  const { offset, limit } = pageOf(page);
  const search = (Array.isArray(q) ? q[0] : q)?.trim() || undefined;
  // Only the API's statuses; anything else lists them all.
  const statuses = Object.keys(statusWords.server) as (keyof typeof statusWords.server)[];
  const wanted = statuses.find((known) => known === (Array.isArray(status) ? status[0] : status));
  const { data: servers, response } = await serverApi((await cookies()).toString()).GET(
    "/teams/{teamId}/servers",
    { params: { path: { teamId }, query: { limit, offset, q: search, status: wanted } } },
  );
  if (!servers) throw new Error(`GET servers answered ${response.status}`);
  const canManage = canManageServers(team.role);

  return (
    <ListPage
      header={{
        breadcrumb: [{ label: team.name, href: `/teams/${teamId}` }, { label: "Servers" }],
        title: "Servers",
        meta: "Ubuntu servers this team runs Odoo on, managed over SSH",
        actions: canManage
          ? { primary: { label: "Add server", href: `/teams/${teamId}/servers/new` } }
          : undefined,
      }}
    >
      <ServersList
        teamId={teamId}
        servers={servers.map((server) => ({ ...server, added: formatDate(server.createdAt) }))}
        total={totalOf(response)}
        searching={search !== undefined || wanted !== undefined}
        canManage={canManage}
      />
    </ListPage>
  );
}
