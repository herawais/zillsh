import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { InstanceMetrics } from "@/components/metrics";
import { InstanceStatus } from "@/components/status";
import { Skeleton } from "@/components/ui/skeleton";
import { serverApi } from "@/lib/api/client";
import { getTeam } from "@/lib/current-user";

export const metadata: Metadata = { title: "Instance" };

type Params = Pick<
  PageProps<"/teams/[teamId]/projects/[projectId]/instances/[instanceId]">,
  "params"
>;

// A branch's instance. Its sections stack, so later ones (logs, mail, the web
// shell) can be added below or grouped then.
export default function InstancePage({ params }: Params) {
  return (
    <Suspense fallback={<Skeleton className="h-96 max-w-4xl" />}>
      <Instance params={params} />
    </Suspense>
  );
}

async function Instance({ params }: Params) {
  const { teamId, projectId, instanceId } = await params;
  await getTeam(teamId);
  const { data: project, response } = await serverApi((await cookies()).toString()).GET(
    "/teams/{teamId}/projects/{projectId}",
    { params: { path: { teamId, projectId } } },
  );
  if (!project && [400, 404].includes(response.status)) notFound();
  if (!project) throw new Error(`GET project answered ${response.status}`);
  const branch = project.branches.find((b) => b.instance?.id === instanceId);
  if (!branch?.instance) notFound();
  const { instance } = branch;

  return (
    <div className="max-w-4xl space-y-8">
      <div className="space-y-2">
        <Link
          href={`/teams/${teamId}/projects/${projectId}`}
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          {project.name}
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">
            <span className="font-mono">{branch.name}</span>
          </h1>
          <InstanceStatus status={instance.status} />
        </div>
        <a
          href={instance.url}
          target="_blank"
          rel="noreferrer"
          className="font-mono text-sm underline-offset-4 hover:underline"
        >
          {instance.hostname}
        </a>
      </div>
      <InstanceMetrics teamId={teamId} instanceId={instance.id} />
    </div>
  );
}
