import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { DomainSettings } from "@/components/domain-settings";
import { StorageSettings } from "@/components/storage-settings";
import { TeamSettings } from "@/components/team-settings";
import { WebhookSettings } from "@/components/webhook-settings";
import { Skeleton } from "@/components/ui/skeleton";
import { serverApi } from "@/lib/api/client";
import { getTeam } from "@/lib/current-user";

export const metadata: Metadata = { title: "Team settings" };

export default function SettingsPage({ params }: PageProps<"/teams/[teamId]/settings">) {
  return (
    <div className="max-w-xl space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">Team settings</h1>
      <Suspense fallback={<Skeleton className="h-64" />}>
        <Settings params={params} />
      </Suspense>
    </div>
  );
}

async function Settings({ params }: Pick<PageProps<"/teams/[teamId]/settings">, "params">) {
  const team = await getTeam((await params).teamId);
  // Not found while the team has no backup storage yet.
  const { data: storage = null } = await serverApi((await cookies()).toString()).GET(
    "/teams/{teamId}/backup-storage",
    { params: { path: { teamId: team.id } } },
  );
  if (team.role !== "owner") {
    return (
      <div className="space-y-2 text-sm">
        <p>
          Base domain:{" "}
          <span className="font-mono">{team.baseDomain ?? "not set"}</span>
          {team.baseDomain && `, certificates: ${team.tls === "letsencrypt" ? "Let's Encrypt" : "none"}`}
        </p>
        <p>
          Backups:{" "}
          {storage ? (
            <span className="font-mono">
              {storage.bucket} at {storage.endpoint}
            </span>
          ) : (
            "no storage set"
          )}
        </p>
        <p className="text-muted-foreground">Only owners can change this team&apos;s settings.</p>
      </div>
    );
  }
  return (
    <div className="space-y-6">
      <DomainSettings team={team} />
      <StorageSettings teamId={team.id} storage={storage} />
      <WebhookSettings teamId={team.id} url={team.webhookUrl} />
      {/* Keyed by name, so the form starts from the new name after a rename. */}
      <TeamSettings key={team.name} team={{ id: team.id, name: team.name }} />
    </div>
  );
}
