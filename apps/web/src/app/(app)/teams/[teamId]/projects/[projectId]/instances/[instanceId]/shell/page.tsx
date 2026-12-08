import type { Metadata } from "next";
import { Suspense } from "react";
import { InstanceShell } from "@/components/instance-shell";
import { SectionSkeleton } from "@/components/kit/page-skeleton";
import { getTeam } from "@/lib/current-user";
import { getInstance } from "@/lib/instance";
import { canOpenShell } from "@/lib/roles";

export const metadata: Metadata = { title: "Instance shell" };

type Props = Pick<PageProps<"/teams/[teamId]/projects/[projectId]/instances/[instanceId]/shell">, "params">;

// A shell as the instance's own user. The session ends when this tab's page is
// left (its effects are cleaned up) or the browser leaves the page (pagehide).
export default function ShellPage({ params }: Props) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <Shell params={params} />
    </Suspense>
  );
}

async function Shell({ params }: Props) {
  const { teamId, projectId, instanceId } = await params;
  const [team, { stage }] = await Promise.all([getTeam(teamId), getInstance(teamId, projectId, instanceId)]);
  if (!canOpenShell(team.role, stage))
    return <p className="text-muted-foreground">Developers cannot open a shell on production.</p>;
  return <InstanceShell teamId={teamId} instanceId={instanceId} />;
}
