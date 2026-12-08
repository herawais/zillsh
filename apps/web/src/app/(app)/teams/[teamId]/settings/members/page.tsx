import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { SectionSkeleton } from "@/components/kit/page-skeleton";
import { TeamMembers } from "@/components/team-members";
import { serverApi } from "@/lib/api/client";
import { getCurrentUser, getTeam } from "@/lib/current-user";
import { grantableRoles } from "@/lib/roles";
import { formatDate } from "@/lib/utils";

export const metadata: Metadata = { title: "Members" };

export default function MembersPage({ params }: PageProps<"/teams/[teamId]/settings/members">) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <Members params={params} />
    </Suspense>
  );
}

async function Members({ params }: Pick<PageProps<"/teams/[teamId]/settings/members">, "params">) {
  const { teamId } = await params;
  const [team, me] = await Promise.all([getTeam(teamId), getCurrentUser()]);
  const client = serverApi((await cookies()).toString());
  const inTeam = { params: { path: { teamId } } };
  const mayInvite = grantableRoles(team.role).length > 0;
  const [members, invites] = await Promise.all([
    client.GET("/teams/{teamId}/members", inTeam),
    mayInvite ? client.GET("/teams/{teamId}/invites", inTeam) : undefined,
  ]);
  if (!members.data) throw new Error(`GET members answered ${members.response.status}`);

  return (
    <TeamMembers
      team={{ id: team.id, name: team.name, role: team.role }}
      members={members.data}
      invites={
        invites?.data?.map((invite) => ({
          ...invite,
          created: formatDate(invite.createdAt),
          expires: formatDate(invite.expiresAt),
        })) ?? null
      }
      meId={me.id}
    />
  );
}
