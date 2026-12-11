import { Suspense } from "react";
import { PageSkeleton } from "@/components/kit/page-skeleton";
import { RecordPage } from "@/components/kit/record-page";
import { getTeam } from "@/lib/current-user";

// The team as a record: the sidebar's Settings opens it on General. The bar's
// "Settings" is its only title; its tabs sit under it.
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
      bar={{ breadcrumb: [{ label: "Settings" }] }}
      tabs={[
        { label: "General", href: `${base}/general` },
        { label: "Members", href: `${base}/members` },
        { label: "Backup storage", href: `${base}/backup-storage` },
        { label: "Notifications", href: `${base}/notifications` },
      ]}
    >
      {children}
    </RecordPage>
  );
}
