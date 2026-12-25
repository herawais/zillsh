import { Suspense } from "react";
import { PageSkeleton } from "@/components/kit/page-skeleton";
import { RecordPage } from "@/components/kit/record-page";
import { getTeam } from "@/lib/current-user";
import { canManageIntegrations, canManageSubmoduleKeys } from "@/lib/roles";

// The team as a record: the sidebar's Settings opens it on General.
// next.config.ts sends the old /members and /settings URLs here.
export default function TeamSettingsLayout({ children, params }: LayoutProps<"/teams/[teamId]/settings">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <TeamRecord params={params}>{children}</TeamRecord>
    </Suspense>
  );
}

async function TeamRecord({
  params,
  children,
}: Pick<LayoutProps<"/teams/[teamId]/settings">, "params" | "children">) {
  const team = await getTeam((await params).teamId);
  const base = `/teams/${team.id}/settings`;
  return (
    <RecordPage
      header={{
        breadcrumb: [{ label: "Settings" }],
        description: "The team's name, members, backup storages, integrations, submodule keys and notifications.",
        tabs: [
          { label: "General", href: `${base}/general` },
          { label: "Members", href: `${base}/members` },
          { label: "Backup storages", href: `${base}/backup-storage` },
          // Developers may not see the team's integrations (T-104): no tab for them.
          ...(canManageIntegrations(team.role) ? [{ label: "Integrations", href: `${base}/integrations` }] : []),
          ...(canManageSubmoduleKeys(team.role) ? [{ label: "Submodule keys", href: `${base}/submodule-keys` }] : []),
          { label: "Notifications", href: `${base}/notifications` },
        ],
      }}
    >
      {children}
    </RecordPage>
  );
}
