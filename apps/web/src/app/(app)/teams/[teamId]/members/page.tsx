import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { CreateInvite, RevokeInvite } from "@/components/invite-controls";
import { MemberRow } from "@/components/member-row";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { serverApi } from "@/lib/api/client";
import { getCurrentUser, getTeam } from "@/lib/current-user";
import { grantableRoles } from "@/lib/roles";
import { formatDate } from "@/lib/utils";

export const metadata: Metadata = { title: "Members" };

export default function MembersPage({ params }: PageProps<"/teams/[teamId]/members">) {
  return (
    <Suspense fallback={<Skeleton className="h-64 max-w-3xl" />}>
      <Members params={params} />
    </Suspense>
  );
}

async function Members({ params }: Pick<PageProps<"/teams/[teamId]/members">, "params">) {
  const { teamId } = await params;
  const [team, me] = await Promise.all([getTeam(teamId), getCurrentUser()]);
  const client = serverApi((await cookies()).toString());
  const roles = grantableRoles(team.role);
  const inTeam = { params: { path: { teamId } } };
  const [members, invites] = await Promise.all([
    client.GET("/teams/{teamId}/members", inTeam),
    roles.length > 0 ? client.GET("/teams/{teamId}/invites", inTeam) : undefined,
  ]);
  if (!members.data) throw new Error(`GET members answered ${members.response.status}`);

  return (
    <div className="max-w-3xl space-y-10">
      <section className="space-y-4">
        <h1 className="text-2xl font-semibold tracking-tight">Members</h1>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Email</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {members.data.map((member) => (
              <MemberRow
                key={member.userId}
                teamId={teamId}
                member={member}
                myRole={team.role}
                isMe={member.userId === me.id}
              />
            ))}
          </TableBody>
        </Table>
      </section>

      {invites?.data && (
        <section className="space-y-4">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold">Invites</h2>
            <p className="text-sm text-muted-foreground">
              An invite link works once and expires after 7 days. Zill sends no email: copy the
              link and share it yourself.
            </p>
          </div>
          <CreateInvite teamId={teamId} roles={roles} />
          {invites.data.length === 0 ? (
            <p className="text-sm text-muted-foreground">No pending invites.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Role</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead>Expires</TableHead>
                  <TableHead>
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {invites.data.map((invite) => (
                  <TableRow key={invite.id}>
                    <TableCell>
                      <Badge variant="secondary">{invite.role}</Badge>
                    </TableCell>
                    <TableCell>{formatDate(invite.createdAt)}</TableCell>
                    <TableCell>{formatDate(invite.expiresAt)}</TableCell>
                    <TableCell className="text-right">
                      <RevokeInvite
                        teamId={teamId}
                        inviteId={invite.id}
                        label={`Revoke the ${invite.role} invite created ${formatDate(invite.createdAt)}`}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </section>
      )}
    </div>
  );
}
