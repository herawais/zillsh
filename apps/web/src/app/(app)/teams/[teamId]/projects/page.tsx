import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { ListPage } from "@/components/kit/list-page";
import { PageSkeleton } from "@/components/kit/page-skeleton";
import { ProjectsList } from "@/components/projects-list";
import { serverApi } from "@/lib/api/client";
import { getTeam } from "@/lib/current-user";
import { canManageProjects } from "@/lib/roles";
import { formatDate } from "@/lib/utils";

export const metadata: Metadata = { title: "Projects" };

export default function ProjectsPage({ params }: PageProps<"/teams/[teamId]/projects">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Projects params={params} />
    </Suspense>
  );
}

async function Projects({ params }: Pick<PageProps<"/teams/[teamId]/projects">, "params">) {
  const { teamId } = await params;
  const team = await getTeam(teamId);
  const client = serverApi((await cookies()).toString());
  const inTeam = { params: { path: { teamId } } };
  const [projects, servers] = await Promise.all([
    client.GET("/teams/{teamId}/projects", inTeam),
    client.GET("/teams/{teamId}/servers", inTeam),
  ]);
  if (!projects.data) throw new Error(`GET projects answered ${projects.response.status}`);
  const serverName = new Map(servers.data?.map((server) => [server.id, server.name]));
  // The list has no branch counts: each project's own response has its branches.
  const branchCounts = await Promise.all(
    projects.data.map(async (project) => {
      const { data } = await client.GET("/teams/{teamId}/projects/{projectId}", {
        params: { path: { teamId, projectId: project.id } },
      });
      return data?.branches.length ?? null;
    }),
  );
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
        projects={projects.data.map((project, index) => ({
          id: project.id,
          name: project.name,
          gitUrl: project.gitUrl,
          odooVersion: project.odooVersion,
          server: serverName.get(project.serverId) ?? "unknown",
          branches: branchCounts[index],
          created: formatDate(project.createdAt),
        }))}
        canManage={canManage}
      />
    </ListPage>
  );
}
