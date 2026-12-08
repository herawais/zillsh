import { Suspense } from "react";
import { PageSkeleton } from "@/components/kit/page-skeleton";
import { ProjectRecord } from "@/components/project-record";
import { getTeam } from "@/lib/current-user";
import { getProject, getServerName } from "@/lib/project";
import { canManageProjects } from "@/lib/roles";

// A project as a record: the header and tabs stay while the tabs' pages change.
// Its instances live beside this group (../instances), with a record of their own.
export default function ProjectRecordLayout({
  children,
  params,
}: LayoutProps<"/teams/[teamId]/projects/[projectId]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Project params={params}>{children}</Project>
    </Suspense>
  );
}

async function Project({
  params,
  children,
}: Pick<LayoutProps<"/teams/[teamId]/projects/[projectId]">, "params" | "children">) {
  const { teamId, projectId } = await params;
  const team = await getTeam(teamId);
  const project = await getProject(teamId, projectId);
  const serverName = await getServerName(teamId, project.serverId);
  return (
    <ProjectRecord
      team={{ id: team.id, name: team.name }}
      project={{
        id: project.id,
        name: project.name,
        gitUrl: project.gitUrl,
        odooVersion: project.odooVersion,
        serverName,
        branches: project.branches.map((branch) => branch.name),
      }}
      canManage={canManageProjects(team.role)}
    >
      {children}
    </ProjectRecord>
  );
}
