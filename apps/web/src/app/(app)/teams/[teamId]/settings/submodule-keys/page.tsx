import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { SectionSkeleton } from "@/components/kit/page-skeleton";
import { SubmoduleKeys } from "@/components/submodule-keys";
import { serverApi } from "@/lib/api/client";
import { getTeam } from "@/lib/current-user";
import { canManageSubmoduleKeys } from "@/lib/roles";

export const metadata: Metadata = { title: "Submodule keys" };

type Props = Pick<PageProps<"/teams/[teamId]/settings/submodule-keys">, "params">;

export default function SubmoduleKeysPage({ params }: Props) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <TeamSubmoduleKeys params={params} />
    </Suspense>
  );
}

async function TeamSubmoduleKeys({ params }: Props) {
  const team = await getTeam((await params).teamId);
  // The API refuses developers even the list: they are told the tab isn't theirs.
  if (!canManageSubmoduleKeys(team.role)) return <SubmoduleKeys teamId={team.id} submoduleKeys={null} />;
  const { data, response } = await serverApi((await cookies()).toString()).GET("/teams/{teamId}/submodule-keys", {
    params: { path: { teamId: team.id } },
  });
  if (!data) throw new Error(`GET submodule keys answered ${response.status}`);
  return <SubmoduleKeys teamId={team.id} submoduleKeys={data} />;
}
