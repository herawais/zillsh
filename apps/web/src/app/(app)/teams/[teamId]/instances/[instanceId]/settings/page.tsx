import type { Metadata } from "next";
import { Suspense } from "react";
import { InstanceSettings } from "@/components/instance-settings";
import { SectionSkeleton } from "@/components/kit/page-skeleton";

export const metadata: Metadata = { title: "Instance settings" };

type Props = Pick<PageProps<"/teams/[teamId]/instances/[instanceId]/settings">, "params">;

export default function SettingsPage({ params }: Props) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <Settings params={params} />
    </Suspense>
  );
}

async function Settings({ params }: Props) {
  const { teamId, instanceId } = await params;
  return <InstanceSettings teamId={teamId} instanceId={instanceId} />;
}
