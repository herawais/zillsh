import type { Metadata } from "next";
import { Suspense } from "react";
import { InstanceMail } from "@/components/instance-mail";
import { SectionSkeleton } from "@/components/kit/page-skeleton";
import { inCluster } from "@/lib/cluster";
import { getInstance } from "@/lib/instance";
import { Supported } from "@/components/supported";

export const metadata: Metadata = { title: "Instance mail" };

type Props = Pick<PageProps<"/teams/[teamId]/instances/[instanceId]/mail">, "params">;

// The mail the instance sent, caught where it runs. Not a tab on production.
export default function MailPage({ params }: Props) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <Supported params={params} feature="mail">
        <Mail params={params} />
      </Supported>
    </Suspense>
  );
}

async function Mail({ params }: Props) {
  const { teamId, instanceId } = await params;
  const instance = await getInstance(teamId, instanceId);
  if (instance.production) return <p className="text-muted-foreground">Production sends its mail for real, so none is caught here.</p>;
  return <InstanceMail teamId={teamId} instanceId={instanceId} cluster={inCluster(instance)} />;
}
