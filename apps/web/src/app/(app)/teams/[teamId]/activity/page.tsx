import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { ActivityList } from "@/components/activity-list";
import { ListPage } from "@/components/kit/list-page";
import { PageSkeleton } from "@/components/kit/page-skeleton";
import { serverApi } from "@/lib/api/client";
import { getTeam } from "@/lib/current-user";

export const metadata: Metadata = { title: "Activity" };

export default function ActivityPage({ params }: PageProps<"/teams/[teamId]/activity">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Activity params={params} />
    </Suspense>
  );
}

async function Activity({ params }: Pick<PageProps<"/teams/[teamId]/activity">, "params">) {
  const { teamId } = await params;
  const team = await getTeam(teamId);
  const { data: rows, response } = await serverApi((await cookies()).toString()).GET(
    "/teams/{teamId}/activity",
    { params: { path: { teamId }, query: { limit: 100 } } },
  );
  if (!rows) throw new Error(`GET activity answered ${response.status}`);
  const when = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });

  return (
    <ListPage
      header={{
        breadcrumb: [{ label: team.name, href: `/teams/${teamId}` }, { label: "Activity" }],
        title: "Activity",
        meta: "Everything that happened in this team, newest first",
      }}
    >
      <ActivityList rows={rows.map((row) => ({ ...row, when: when.format(new Date(row.createdAt)) }))} />
    </ListPage>
  );
}
