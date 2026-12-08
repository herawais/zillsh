import type { Metadata } from "next";
import { Suspense } from "react";
import { SectionSkeleton } from "@/components/kit/page-skeleton";
import { ProjectSettings } from "@/components/project-settings";
import { getTeam } from "@/lib/current-user";
import { getProject, getServerName } from "@/lib/project";
import { canManageProjects } from "@/lib/roles";

export const metadata: Metadata = { title: "Project settings" };

type Params = Pick<PageProps<"/teams/[teamId]/projects/[projectId]/settings">, "params">;

export default function SettingsPage({ params }: Params) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <Settings params={params} />
    </Suspense>
  );
}

async function Settings({ params }: Params) {
  const { teamId, projectId } = await params;
  const [team, project] = await Promise.all([getTeam(teamId), getProject(teamId, projectId)]);
  const { id, name, gitUrl, odooVersion, deployKey, webhookUrl } = project;
  return (
    <ProjectSettings
      teamId={teamId}
      project={{ id, name, gitUrl, odooVersion, deployKey, webhookUrl }}
      serverName={await getServerName(teamId, project.serverId)}
      canEdit={canManageProjects(team.role)}
    />
  );
}
