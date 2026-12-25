import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { InstanceRepositories } from "@/components/instance-repositories";
import { SectionSkeleton } from "@/components/kit/page-skeleton";
import { serverApi } from "@/lib/api/client";
import { getTeam } from "@/lib/current-user";
import { getInstance } from "@/lib/instance";
import { requestTime } from "@/lib/request-time";
import { canManageInstances, canManageSubmoduleKeys } from "@/lib/roles";

export const metadata: Metadata = { title: "Instance repositories" };

type Props = Pick<PageProps<"/teams/[teamId]/instances/[instanceId]/repositories">, "params">;

export default function RepositoriesPage({ params }: Props) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <Repositories params={params} />
    </Suspense>
  );
}

async function Repositories({ params }: Props) {
  const { teamId, instanceId } = await params;
  const client = serverApi((await cookies()).toString());
  const [team, instance, repositories, now] = await Promise.all([
    getTeam(teamId),
    getInstance(teamId, instanceId),
    client.GET("/teams/{teamId}/instances/{instanceId}/repositories", {
      params: { path: { teamId, instanceId } },
    }),
    requestTime(),
  ]);
  if (!repositories.data) throw new Error(`GET repositories answered ${repositories.response.status}`);
  // The API refuses developers the list, and they choose none.
  const submoduleKeys = canManageSubmoduleKeys(team.role)
    ? await client.GET("/teams/{teamId}/submodule-keys", { params: { path: { teamId } } })
    : { data: [] };
  if (!submoduleKeys.data) throw new Error("GET submodule keys failed");
  // The duplicates the last finished update found: a queued one has found none yet.
  const latest = instance.latestUpdate;
  const finished = latest && (latest.status === "success" || latest.status === "failed") ? latest : instance.currentUpdate;

  return (
    <InstanceRepositories
      teamId={teamId}
      instance={{
        id: instance.id,
        name: instance.name,
        production: instance.production,
        odooVersion: instance.odooVersion,
      }}
      repositories={repositories.data}
      duplicates={finished?.duplicates ?? []}
      submoduleKeys={submoduleKeys.data}
      canManage={canManageInstances(team.role)}
      now={now}
    />
  );
}
