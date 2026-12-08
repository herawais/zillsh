import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { BuildView } from "@/components/build-view";
import { Skeleton } from "@/components/ui/skeleton";
import { serverApi } from "@/lib/api/client";
import { getTeam } from "@/lib/current-user";

export const metadata: Metadata = { title: "Build" };

type Params = Pick<PageProps<"/teams/[teamId]/projects/[projectId]/builds/[buildId]">, "params">;

export default function BuildPage({ params }: Params) {
  return (
    <Suspense fallback={<Skeleton className="h-96 max-w-4xl" />}>
      <Build params={params} />
    </Suspense>
  );
}

async function Build({ params }: Params) {
  const { teamId, projectId, buildId } = await params;
  await getTeam(teamId);
  const client = serverApi((await cookies()).toString());
  const [build, project] = await Promise.all([
    client.GET("/teams/{teamId}/projects/{projectId}/builds/{buildId}", {
      params: { path: { teamId, projectId, buildId }, query: { logOffset: 0 } },
    }),
    client.GET("/teams/{teamId}/projects/{projectId}", { params: { path: { teamId, projectId } } }),
  ]);
  if (!build.data || !project.data) {
    if ([400, 404].includes(build.response.status)) notFound();
    throw new Error(`GET build answered ${build.response.status}`);
  }

  return (
    <div className="max-w-4xl space-y-4">
      <Link
        href={`/teams/${teamId}/projects/${projectId}`}
        className="text-sm text-muted-foreground underline-offset-4 hover:underline"
      >
        {project.data.name}
      </Link>
      <BuildView
        teamId={teamId}
        projectId={projectId}
        initialBuild={build.data}
        hostnames={Object.fromEntries(
          project.data.branches.flatMap((branch) =>
            branch.instance ? [[branch.instance.id, branch.instance.hostname]] : [],
          ),
        )}
      />
    </div>
  );
}
