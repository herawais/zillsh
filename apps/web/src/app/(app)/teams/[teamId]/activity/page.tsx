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

export default function ActivityPage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Activity params={params} searchParams={searchParams} />
    </Suspense>
  );
}

// The team's activity, newest first, a page at a time: searched by message and
// filtered by instance and kind on the server. "View all" under an instance's
// feed opens it with ?instanceId=. Live: the provider refreshes it as activity
// arrives.
async function Activity({ params, searchParams }: Props) {
  const [{ teamId }, query] = await Promise.all([params, searchParams]);
  const team = await getTeam(teamId);
  const client = serverApi((await cookies()).toString());
  const { offset, limit } = pageOf(query.page);
  const search = one(query.q)?.trim() || undefined;
  // Only values the API takes; anything else lists everything.
  const instanceId = one(query.instanceId)?.trim() || undefined;
  const kind = kindGroups.find(({ value }) => value === one(query.kind))?.value;

  const [activity, instances] = await Promise.all([
    client.GET("/teams/{teamId}/activity", {
      params: { path: { teamId }, query: { limit, offset, q: search, instanceId, kind } },
    }),
    // For the instance filter and the rows' instance names.
    client.GET("/teams/{teamId}/instances", { params: { path: { teamId }, query: { limit: 100 } } }),
  ]);
  if (!activity.data) throw new Error(`GET activity answered ${activity.response.status}`);
  const when = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });
  const known = (instances.data ?? []).map(({ id, name }) => ({ id, name }));
  // An instance filtered by that is gone keeps a name in the filter, so it can be cleared.
  const filtered =
    instanceId && !known.some(({ id }) => id === instanceId) ? [{ id: instanceId, name: "A removed instance" }] : [];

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
        searching={search !== undefined || instanceId !== undefined || kind !== undefined}
        instances={[...known, ...filtered]}
      />
    </ListPage>
  );
}
