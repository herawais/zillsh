import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { ListPage } from "@/components/kit/list-page";
import { PageSkeleton } from "@/components/kit/page-skeleton";
import { ProjectsList } from "@/components/projects-list";
import { serverApi } from "@/lib/api/client";
import { getTeam } from "@/lib/current-user";
import { pageOf, totalOf } from "@/lib/paging";
import { canManageProjects } from "@/lib/roles";
import { formatDate } from "@/lib/utils";

export const metadata: Metadata = { title: "Projects" };

type Props = Pick<PageProps<"/teams/[teamId]/projects">, "params" | "searchParams">;

const odooVersions = ["19.0", "18.0", "17.0", "16.0"] as const;

export default function ProjectsPage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Projects params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Projects({ params, searchParams }: Props) {
  const [{ teamId }, { page, q, odooVersion }] = await Promise.all([params, searchParams]);
  const team = await getTeam(teamId);
  const client = serverApi((await cookies()).toString());
  const { offset, limit } = pageOf(page);
  const search = (Array.isArray(q) ? q[0] : q)?.trim() || undefined;
  // Only the versions Zillsh knows; anything else lists them all.
  const version = odooVersions.find((known) => known === (Array.isArray(odooVersion) ? odooVersion[0] : odooVersion));
  const [projects, servers] = await Promise.all([
    client.GET("/teams/{teamId}/projects", {
      params: { path: { teamId }, query: { limit, offset, q: search, odooVersion: version } },
    }),
    // Only for the server names in the rows.
    client.GET("/teams/{teamId}/servers", { params: { path: { teamId }, query: { limit: 100 } } }),
  ]);
  if (!projects.data) throw new Error(`GET projects answered ${projects.response.status}`);
  const serverName = new Map(servers.data?.map((server) => [server.id, server.name]));
  const canManage = canManageProjects(team.role);

  return (
    <ListPage
      header={{
        breadcrumb: [{ label: team.name, href: `/teams/${teamId}` }, { label: "Projects" }],
        title: "Projects",
        meta: "Odoo repositories this team deploys, one instance per branch",
        actions: canManage ? { primary: { label: "New project", href: `/teams/${teamId}/projects/new` } } : undefined,
      }}
    >
      <ProjectsList
        teamId={teamId}
        projects={projects.data.map((project) => ({
          id: project.id,
          name: project.name,
          gitUrl: project.gitUrl,
          odooVersion: project.odooVersion,
          server: serverName.get(project.serverId) ?? "unknown",
          branches: project.branchCount,
          created: formatDate(project.createdAt),
        }))}
        total={totalOf(projects.response)}
        searching={search !== undefined || version !== undefined}
        canManage={canManage}
      />
    </ListPage>
  );
}
