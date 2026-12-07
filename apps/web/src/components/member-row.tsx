"use client";

import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { TableCell, TableRow } from "@/components/ui/table";
import { useApiCall } from "@/hooks/use-api-call";
import { useHydrated } from "@/hooks/use-hydrated";
import { api, inTeam } from "@/lib/api/client";
import { canManage, grantableRoles, type Role } from "@/lib/roles";

type Member = { userId: string; name: string; email: string; role: Role };

/** One member, with the role and removal controls the viewer's role allows. */
export function MemberRow({
  teamId,
  member,
  myRole,
  isMe,
}: {
  teamId: string;
  member: Member;
  myRole: Role;
  isMe: boolean;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const { pending, error, run } = useApiCall();
  const editable = !isMe && canManage(myRole, member.role);
  const params = { path: { userId: member.userId } };

  function changeRole(role: Role) {
    run(
      () => api.PATCH("/teams/{teamId}/members/{userId}", inTeam(teamId, { params, body: { role } })),
      () => router.refresh(),
    );
  }

  function remove() {
    run(
      () => api.DELETE("/teams/{teamId}/members/{userId}", inTeam(teamId, { params })),
      () => {
        if (isMe) router.replace("/"); // left the team
        router.refresh();
      },
    );
  }

  return (
    <TableRow>
      <TableCell className="font-medium">
        {member.name}
        {isMe && <span className="font-normal text-muted-foreground"> (you)</span>}
      </TableCell>
      <TableCell>{member.email}</TableCell>
      <TableCell>
        {editable ? (
          <NativeSelect
            size="sm"
            aria-label={`Role of ${member.name}`}
            value={member.role}
            disabled={!hydrated || pending}
            onChange={(event) => changeRole(event.target.value as Role)}
          >
            {grantableRoles(myRole).map((role) => (
              <NativeSelectOption key={role} value={role}>
                {role}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        ) : (
          <Badge variant="secondary">{member.role}</Badge>
        )}
      </TableCell>
      <TableCell className="text-right">
        {(isMe || editable) && (
          <Button
            variant="outline"
            size="sm"
            disabled={!hydrated || pending}
            onClick={remove}
            aria-label={isMe ? undefined : `Remove ${member.name}`}
          >
            {isMe ? "Leave team" : "Remove"}
          </Button>
        )}
        {error && (
          <p role="alert" className="mt-1 text-sm whitespace-normal text-destructive">
            {error}
          </p>
        )}
      </TableCell>
    </TableRow>
  );
}
