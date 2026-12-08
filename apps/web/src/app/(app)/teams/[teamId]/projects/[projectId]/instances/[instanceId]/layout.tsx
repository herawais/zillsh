import { Suspense } from "react";
import { InstanceRecord } from "@/components/instance-record";
import { PageSkeleton } from "@/components/kit/page-skeleton";
import { getTeam } from "@/lib/current-user";
import { getInstance } from "@/lib/instance";

type Props = LayoutProps<"/teams/[teamId]/projects/[projectId]/instances/[instanceId]">;

// A branch's instance as a record: its header and tabs stay while its tabs,
// each a page of its own below, change. Outside the project's own tabs.
export default function InstanceLayout({ children, params }: Props) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Instance params={params}>{children}</Instance>
    </Suspense>
  );
}

async function Instance({ params, children }: Pick<Props, "params" | "children">) {
  const { teamId, projectId, instanceId } = await params;
  const team = await getTeam(teamId);
  const instance = await getInstance(teamId, projectId, instanceId);
  return (
    <InstanceRecord teamId={teamId} role={team.role} instance={instance}>
      {children}
    </InstanceRecord>
  );
}
