import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { SectionSkeleton } from "@/components/kit/page-skeleton";
import { TeamMembers } from "@/components/team-members";
import { serverApi } from "@/lib/api/client";
import { getCurrentUser, getTeam } from "@/lib/current-user";
import { grantableRoles } from "@/lib/roles";
import { pageOf, totalOf } from "@/lib/paging";
import { formatDate } from "@/lib/utils";

export const metadata: Metadata = { title: "Members" };

type Props = Pick<PageProps<"/teams/[teamId]/settings/members">, "params" | "searchParams">;

export default function MembersPage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <Members params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Members({ params, searchParams }: Props) {
  const [{ teamId }, { page, q }] = await Promise.all([params, searchParams]);
  const [team, me] = await Promise.all([getTeam(teamId), getCurrentUser()]);
  const client = serverApi((await cookies()).toString());
  const { offset, limit } = pageOf(page);
  const search = (Array.isArray(q) ? q[0] : q)?.trim() || undefined;
  const mayInvite = grantableRoles(team.role).length > 0;
  const [members, invites] = await Promise.all([
    client.GET("/teams/{teamId}/members", { params: { path: { teamId }, query: { limit, offset, q: search } } }),
    // Pending invites are few and short-lived: the latest 100, without a pager of their own.
    mayInvite
      ? client.GET("/teams/{teamId}/invites", { params: { path: { teamId }, query: { limit: 100 } } })
      : undefined,
  ]);
  if (!members.data) throw new Error(`GET members answered ${members.response.status}`);

  return (
    <TeamMembers
      team={{ id: team.id, name: team.name, role: team.role }}
      members={members.data}
      total={totalOf(members.response)}
      searching={search !== undefined}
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
