import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { InstancesList } from "@/components/instances-list";
import { ListPage } from "@/components/kit/list-page";
import { PageSkeleton } from "@/components/kit/page-skeleton";
import { statusWords } from "@/components/kit/status-pill";
import { serverApi } from "@/lib/api/client";
import { getTeam } from "@/lib/current-user";
import { pageOf, totalOf } from "@/lib/paging";
import { requestTime } from "@/lib/request-time";
import { canManageInstances } from "@/lib/roles";

export const metadata: Metadata = { title: "Instances" };

type Props = Pick<PageProps<"/teams/[teamId]/instances">, "params" | "searchParams">;

/** One value of a search parameter. */
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export default function InstancesPage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Instances params={params} searchParams={searchParams} />
    </Suspense>
  );
}

// The team's instances, 25 a page, as cards or a table: searched by name and
// host name and filtered by status on the server.
async function Instances({ params, searchParams }: Props) {
  const [{ teamId }, query] = await Promise.all([params, searchParams]);
  const team = await getTeam(teamId);
  const { offset, limit } = pageOf(query.page);
  const search = one(query.q)?.trim() || undefined;
  // Only the API's statuses; anything else lists them all.
  const statuses = Object.keys(statusWords.instance) as (keyof typeof statusWords.instance)[];
  const wanted = statuses.find((known) => known === one(query.status));
  const [{ data: instances, response }, now] = await Promise.all([
    serverApi((await cookies()).toString()).GET("/teams/{teamId}/instances", {
      params: { path: { teamId }, query: { limit, offset, q: search, status: wanted } },
    }),
    requestTime(),
  ]);
  if (!instances) throw new Error(`GET instances answered ${response.status}`);

  return (
    <ListPage
      header={{
        breadcrumb: [{ label: team.name, href: `/teams/${teamId}` }, { label: "Instances" }],
        title: "Instances",
        meta: "Odoo instances this team runs, each on one of its servers",
        actions: canManageInstances(team.role)
          ? { primary: { label: "New instance", href: `/teams/${teamId}/instances/new` } }
          : undefined,
      }}
    >
      <InstancesList
        teamId={teamId}
        instances={instances}
        total={totalOf(response)}
        searching={search !== undefined || wanted !== undefined}
        now={now}
      />
    </ListPage>
  );
}
