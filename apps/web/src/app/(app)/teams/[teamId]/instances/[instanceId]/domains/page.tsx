import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { InstanceDomains } from "@/components/instance-domains";
import { SectionSkeleton } from "@/components/kit/page-skeleton";
import { Supported } from "@/components/supported";
import { serverApi } from "@/lib/api/client";
import { inCluster } from "@/lib/cluster";
import { getTeam } from "@/lib/current-user";
import { getInstance, getRunFailure } from "@/lib/instance";
import { requestTime } from "@/lib/request-time";
import { canManageInstances, canManageIntegrations } from "@/lib/roles";

export const metadata: Metadata = { title: "Instance domains" };

type Props = Pick<PageProps<"/teams/[teamId]/instances/[instanceId]/domains">, "params">;

export default function DomainsPage({ params }: Props) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <Supported params={params} feature="domains">
        <Domains params={params} />
      </Supported>
    </Suspense>
  );
}

async function Domains({ params }: Props) {
  const { teamId, instanceId } = await params;
  const [team, instance, domains, now] = await Promise.all([
    getTeam(teamId),
    getInstance(teamId, instanceId),
    serverApi((await cookies()).toString()).GET("/teams/{teamId}/instances/{instanceId}/domains", {
      params: { path: { teamId, instanceId } },
    }),
    requestTime(),
  ]);
  if (!domains.data) throw new Error(`GET domains answered ${domains.response.status}`);
  const { run } = domains.data;
  // A failed domains run's step comes from the end of its log, as an update's does.
  const failure = run?.status === "failed" ? await getRunFailure(teamId, instance.serverId, run.id) : null;

  return (
    <InstanceDomains
      teamId={teamId}
      instance={{
        id: instance.id,
        name: instance.name,
        serverId: instance.serverId,
        serverName: instance.serverName,
        removing: instance.status === "removing",
        cluster: inCluster(instance),
        renewCertificates: instance.supports.renewCertificates,
      }}
      domains={domains.data.domains}
      run={run}
      failedStep={failure?.step ?? null}
      https={domains.data.https}
      canChange={canManageInstances(team.role)}
      canSeeIntegrations={canManageIntegrations(team.role)}
      now={now}
    />
  );
}
