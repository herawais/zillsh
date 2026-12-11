"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CreateInvite } from "@/components/invite-controls";
import { ConfirmDialog } from "@/components/kit/confirm-dialog";
import { DataList } from "@/components/kit/data-list";
import { ListHeading } from "@/components/kit/list-heading";
import { ListToolbar } from "@/components/kit/list-toolbar";
import { useListParam } from "@/components/kit/pager";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useApiCall } from "@/hooks/use-api-call";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";
import { orThrow } from "@/lib/api/error-message";
import type { components } from "@/lib/api/schema";
import { canManage, grantableRoles, type Role } from "@/lib/roles";

type Member = components["schemas"]["MemberDto"];
/** An invite, with its dates formatted by the server, so both render the same text. */
type Invite = components["schemas"]["InviteDto"] & { created: string; expires: string };

/**
 * The team's Members tab: a page of the members, by name, searched by name or
 * email (the API does, through ?q=), with the role changes and removals the
 * viewer's role allows; then the pending invites for those who may invite.
 */
export function TeamMembers({
  team,
  members,
  total,
  searching,
  invites,
  meId,
}: {
  team: { id: string; name: string; role: Role };
  members: Member[];
  /** All the members the search matches, on every page. */
  total: number;
  searching: boolean;
  /** Null for those who may not invite. */
  invites: Invite[] | null;
  meId: string;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const roleChange = useApiCall();
  const revoke = useApiCall();
  const [query, setQuery] = useListParam("q", 300);
  const [removing, setRemoving] = useState<Member | null>(null);
  const teamId = team.id;

  const editable = (member: Member) => member.userId !== meId && canManage(team.role, member.role);
  const memberPath = (member: Member) => ({ path: { teamId, userId: member.userId } });
  const roles = grantableRoles(team.role);

  function changeRole(member: Member, role: Role) {
    roleChange.run(
      () => api.PATCH("/teams/{teamId}/members/{userId}", { params: memberPath(member), body: { role } }),
      () => router.refresh(),
    );
  }

  async function remove(member: Member) {
    await orThrow(api.DELETE("/teams/{teamId}/members/{userId}", { params: memberPath(member) }));
    if (member.userId === meId) router.replace("/"); // left the team
    router.refresh();
  }

  return (
    <div className="flex flex-col">
      <ListToolbar
        search={{ placeholder: "Search members", value: query, onChange: setQuery }}
        pager={{ total }}
      />
      {roleChange.error && (
        <Alert variant="destructive" className="my-3">
          <AlertDescription>{roleChange.error}</AlertDescription>
        </Alert>
      )}
      <DataList
        columns={[
          {
            header: "Name",
            cell: (member) => (
              <span className="font-medium">
                {member.name}
                {member.userId === meId && <span className="font-normal text-muted-foreground"> (you)</span>}
              </span>
            ),
          },
          { header: "Email", cell: (member) => member.email },
          {
            header: "Role",
            cell: (member) =>
              editable(member) ? (
                <NativeSelect
                  size="sm"
                  aria-label={`Role of ${member.name}`}
                  value={member.role}
                  disabled={!hydrated || roleChange.pending}
                  onChange={(event) => changeRole(member, event.target.value as Role)}
                >
                  {roles.map((role) => (
                    <NativeSelectOption key={role} value={role}>
                      {role}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              ) : (
                member.role
              ),
          },
        ]}
        rows={members}
        rowKey={(member) => member.userId}
        rowLabel={(member) => member.name}
        rowMenu={(member) =>
          member.userId === meId
            ? [{ label: "Leave team…", destructive: true, onClick: () => setRemoving(member) }]
            : editable(member)
              ? [{ label: "Remove from team…", destructive: true, onClick: () => setRemoving(member) }]
              : []
        }
        empty={searching ? "No members match the search." : "No members on this page."}
      />
      {removing && (
        <ConfirmDialog
          key={removing.userId}
          open
          onOpenChange={(open) => !open && setRemoving(null)}
          {...(removing.userId === meId
            ? {
                title: `Leave ${team.name}?`,
                description: "You lose access to its servers and instances. To come back, you need a new invite.",
                confirmLabel: "Leave team",
              }
            : {
                title: `Remove ${removing.name} from ${team.name}?`,
                description: "They lose access to this team's servers and instances at once.",
                confirmLabel: "Remove member",
              })}
          destructive
          onConfirm={() => remove(removing)}
        />
      )}

      {invites && (
        <section aria-label="Invites" className="flex flex-col gap-3 pt-6">
          <ListHeading
            title="Invites"
            count={invites.length}
            description="An invite link works once and expires after 7 days. Zillsh sends no email: copy the link and share it yourself."
          />
          <CreateInvite teamId={teamId} roles={roles} />
          {revoke.error && (
            <Alert variant="destructive">
              <AlertDescription>{revoke.error}</AlertDescription>
            </Alert>
          )}
          <DataList
            kind="secondary"
            columns={[
              { header: "Role", cell: (invite) => invite.role },
              { header: "Created", cell: (invite) => invite.created },
              { header: "Expires", cell: (invite) => invite.expires },
            ]}
            rows={invites}
            rowKey={(invite) => invite.id}
            rowLabel={(invite) => `the ${invite.role} invite created ${invite.created}`}
            rowMenu={(invite) => [
              {
                label: "Revoke invite",
                destructive: true,
                disabled: revoke.pending,
                onClick: () =>
                  revoke.run(
                    () =>
                      api.DELETE("/teams/{teamId}/invites/{inviteId}", {
                        params: { path: { teamId, inviteId: invite.id } },
                      }),
                    () => router.refresh(),
                  ),
              },
            ]}
            empty="No pending invites."
          />
        </section>
      )}
    </div>
  );
}
