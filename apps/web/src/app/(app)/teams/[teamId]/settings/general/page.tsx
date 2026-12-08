import type { Metadata } from "next";
import { Suspense } from "react";
import { SectionSkeleton } from "@/components/kit/page-skeleton";
import { TeamGeneral } from "@/components/team-general";
import { getTeam } from "@/lib/current-user";

export const metadata: Metadata = { title: "Team settings" };

export default function GeneralPage({ params }: PageProps<"/teams/[teamId]/settings/general">) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <General params={params} />
    </Suspense>
  );
}

async function General({ params }: Pick<PageProps<"/teams/[teamId]/settings/general">, "params">) {
  const team = await getTeam((await params).teamId);
  return <TeamGeneral team={team} canEdit={team.role === "owner"} />;
}
