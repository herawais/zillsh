import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { BuildView } from "@/components/build-view";
import { SectionSkeleton } from "@/components/kit/page-skeleton";
import { serverApi } from "@/lib/api/client";
import { getProject } from "@/lib/project";

export const metadata: Metadata = { title: "Build" };

type Params = Pick<PageProps<"/teams/[teamId]/projects/[projectId]/builds/[buildId]">, "params">;

// A build's log, under the project's Builds tab.
export default function BuildPage({ params }: Params) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <Build params={params} />
    </Suspense>
  );
}

async function Build({ params }: Params) {
  const { teamId, projectId, buildId } = await params;
  const [project, build] = await Promise.all([
    getProject(teamId, projectId),
    serverApi((await cookies()).toString()).GET("/teams/{teamId}/projects/{projectId}/builds/{buildId}", {
      params: { path: { teamId, projectId, buildId }, query: { logOffset: 0 } },
    }),
  ]);
  if (!build.data) {
    if ([400, 404].includes(build.response.status)) notFound();
    throw new Error(`GET build answered ${build.response.status}`);
  }

  return (
    <BuildView
      teamId={teamId}
      projectId={projectId}
      initialBuild={build.data}
      hostnames={Object.fromEntries(
        project.branches.flatMap((branch) => (branch.instance ? [[branch.instance.id, branch.instance.hostname]] : [])),
      )}
    />
  );
}
