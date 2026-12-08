import type { Metadata } from "next";
import { Suspense } from "react";
import { InstanceSettings } from "@/components/instance-settings";
import { SectionSkeleton } from "@/components/kit/page-skeleton";
import { getTeam } from "@/lib/current-user";

export const metadata: Metadata = { title: "Instance settings" };

type Props = Pick<PageProps<"/teams/[teamId]/projects/[projectId]/instances/[instanceId]/settings">, "params">;

// The last tab: the stage, and removing the branch.
export default function SettingsPage({ params }: Props) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <Settings params={params} />
    </Suspense>
  );
}

async function Settings({ params }: Props) {
  const { teamId, projectId, instanceId } = await params;
  const team = await getTeam(teamId);
  return <InstanceSettings teamId={teamId} projectId={projectId} instanceId={instanceId} role={team.role} />;
}
