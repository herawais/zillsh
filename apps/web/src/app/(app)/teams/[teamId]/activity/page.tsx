import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { ActivityList } from "@/components/activity-list";
import { ListPage } from "@/components/kit/list-page";
import { PageSkeleton } from "@/components/kit/page-skeleton";
import { kindGroups } from "@/lib/activity";
import { serverApi } from "@/lib/api/client";
import { getTeam } from "@/lib/current-user";
import { pageOf, totalOf } from "@/lib/paging";

export const metadata: Metadata = { title: "Activity" };

type Props = Pick<PageProps<"/teams/[teamId]/activity">, "params" | "searchParams">;

/** One value of a search parameter. */
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function ActivityPage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Activity params={params} searchParams={searchParams} />
    </Suspense>
  );
}

// The team's activity, newest first, a page at a time: searched by message and
// filtered by project and kind on the server. "View all" under a project's or an
// instance's feed opens it with ?projectId= or ?instanceId=. Live: the provider
// refreshes it as activity arrives.
async function Activity({ params, searchParams }: Props) {
  const [{ teamId }, query] = await Promise.all([params, searchParams]);
  const team = await getTeam(teamId);
  const client = serverApi((await cookies()).toString());
  const { offset, limit } = pageOf(query.page);
  const search = one(query.q)?.trim() || undefined;
  // Only values the API takes; anything else lists everything.
  const projectId = uuid.test(one(query.projectId) ?? "") ? one(query.projectId) : undefined;
  const instanceId = one(query.instanceId)?.trim() || undefined;
  const kind = kindGroups.find(({ value }) => value === one(query.kind))?.value;

  const [activity, projects, instance] = await Promise.all([
    client.GET("/teams/{teamId}/activity", {
      params: { path: { teamId }, query: { limit, offset, q: search, projectId, instanceId, kind } },
    }),
    // For the project filter and the rows' project names.
    client.GET("/teams/{teamId}/projects", { params: { path: { teamId }, query: { limit: 100 } } }),
    instanceId
      ? client.GET("/teams/{teamId}/instances/{instanceId}", { params: { path: { teamId, instanceId } } })
      : undefined,
  ]);
  if (!activity.data) throw new Error(`GET activity answered ${activity.response.status}`);
  const when = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });
  const shownInstance = instance?.data;

  return (
    <ListPage
      header={{
        breadcrumb: [{ label: team.name, href: `/teams/${teamId}` }, { label: "Activity" }],
        title: "Activity",
        meta: "Everything that happened in this team, newest first",
      }}
    >
      <ActivityList
        rows={activity.data.map((row) => ({ ...row, when: when.format(new Date(row.createdAt)) }))}
        total={totalOf(activity.response)}
        searching={search !== undefined || projectId !== undefined || instanceId !== undefined || kind !== undefined}
        projects={(projects.data ?? []).map(({ id, name }) => ({ id, name }))}
        instance={
          instanceId
            ? shownInstance
              ? `${shownInstance.branch} on ${shownInstance.projectName}`
              : "a removed instance"
            : undefined
        }
      />
    </ListPage>
  );
}
