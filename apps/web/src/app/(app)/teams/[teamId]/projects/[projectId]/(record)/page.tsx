import type { Metadata } from "next";
import { Suspense } from "react";
import { SectionSkeleton } from "@/components/kit/page-skeleton";
import { Pipeline } from "@/components/pipeline";
import { getTeam } from "@/lib/current-user";
import { pipelineBranch } from "@/lib/pipeline";
import { getProject } from "@/lib/project";
import { requestTime } from "@/lib/request-time";

export const metadata: Metadata = { title: "Pipeline" };

type Params = Pick<PageProps<"/teams/[teamId]/projects/[projectId]">, "params">;

// The project's first tab. It follows builds as they happen: the live layer
// refreshes it on every event of the team (T-044).
export default function PipelinePage({ params }: Params) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <ProjectPipeline params={params} />
    </Suspense>
  );
}

async function ProjectPipeline({ params }: Params) {
  const { teamId, projectId } = await params;
  const [team, project] = await Promise.all([getTeam(teamId), getProject(teamId, projectId)]);
  const now = await requestTime();
  const base = `/teams/${teamId}/projects/${projectId}`;
  return (
    <Pipeline
      teamId={teamId}
      projectId={projectId}
      branches={project.branches.map((branch) => pipelineBranch(branch, base, now))}
      role={team.role}
    />
  );
}
