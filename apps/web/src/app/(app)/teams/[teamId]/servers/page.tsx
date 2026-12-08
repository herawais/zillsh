import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { ListPage } from "@/components/kit/list-page";
import { PageSkeleton } from "@/components/kit/page-skeleton";
import { ServersList } from "@/components/servers-list";
import { serverApi } from "@/lib/api/client";
import { getTeam } from "@/lib/current-user";
import { canManageServers } from "@/lib/roles";
import { formatDate } from "@/lib/utils";

export const metadata: Metadata = { title: "Servers" };

export default function ServersPage({ params }: PageProps<"/teams/[teamId]/servers">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Servers params={params} />
    </Suspense>
  );
}

async function Servers({ params }: Pick<PageProps<"/teams/[teamId]/servers">, "params">) {
  const { teamId } = await params;
  const team = await getTeam(teamId);
  const { data: servers, response } = await serverApi((await cookies()).toString()).GET(
    "/teams/{teamId}/servers",
    { params: { path: { teamId } } },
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
        canManage={canManage}
      />
    </ListPage>
  );
}
