import type { Metadata } from "next";
import { Suspense } from "react";
import { InstanceMail } from "@/components/instance-mail";
import { SectionSkeleton } from "@/components/kit/page-skeleton";
import { getInstance } from "@/lib/instance";

export const metadata: Metadata = { title: "Instance mail" };

type Props = Pick<PageProps<"/teams/[teamId]/projects/[projectId]/instances/[instanceId]/mail">, "params">;

// The mail the instance sent, caught on its server (T-033). Not a tab on production.
export default function MailPage({ params }: Props) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <Mail params={params} />
    </Suspense>
  );
}

async function Mail({ params }: Props) {
  const { teamId, projectId, instanceId } = await params;
  const { stage } = await getInstance(teamId, projectId, instanceId);
  if (stage === "production")
    return <p className="text-muted-foreground">Production sends its mail for real, so none is caught here.</p>;
  return <InstanceMail teamId={teamId} instanceId={instanceId} />;
}
