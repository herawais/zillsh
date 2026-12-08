import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { JoinTeam } from "@/components/join-team";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { serverApi } from "@/lib/api/client";
import { apiErrorMessage } from "@/lib/api/error-message";
import { formatDate } from "@/lib/utils";

export const metadata: Metadata = { title: "Invite" };

// Public (src/proxy.ts lets it through): visitors without an account join here too.
export default function InvitePage({ params }: PageProps<"/invite/[token]">) {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <Invite params={params} />
    </Suspense>
  );
}

async function Invite({ params }: Pick<PageProps<"/invite/[token]">, "params">) {
  const { token } = await params;
  const client = serverApi((await cookies()).toString());
  const [invite, me] = await Promise.all([
    client.GET("/invites/{token}", { params: { path: { token } } }),
    client.GET("/auth/me"), // fails without a valid session, which is fine here
  ]);

  if (!invite.data) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-xl font-bold tracking-tight">
            <h1>{apiErrorMessage(invite.error)}</h1>
          </CardTitle>
          <CardDescription>
            An invite link works once and expires after 7 days. Ask the person who sent it for a
            new one.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <JoinTeam
      token={token}
      teamName={invite.data.teamName}
      role={invite.data.role}
      expires={formatDate(invite.data.expiresAt)}
      userName={me.data?.name}
    />
  );
}
