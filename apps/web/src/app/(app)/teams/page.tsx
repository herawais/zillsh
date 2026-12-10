import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage } from "@/components/kit/list-page";
import { PageSkeleton } from "@/components/kit/page-skeleton";
import { TeamsList } from "@/components/teams-list";
import { serverApi } from "@/lib/api/client";
import { pageOf, totalOf } from "@/lib/paging";

export const metadata: Metadata = { title: "Teams" };

type Props = Pick<PageProps<"/teams">, "searchParams">;

export default function TeamsPage({ searchParams }: Props) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Teams searchParams={searchParams} />
    </Suspense>
  );
}

// The user's teams, by name, a page at a time, searched by name on the server.
async function Teams({ searchParams }: Props) {
  const { page, q } = await searchParams;
  const { offset, limit } = pageOf(page);
  const search = (Array.isArray(q) ? q[0] : q)?.trim() || undefined;
  const { data: teams, response } = await serverApi((await cookies()).toString()).GET("/teams", {
    params: { query: { limit, offset, q: search } },
  });
  if (response.status === 401) redirect("/login");
  if (!teams) throw new Error(`GET teams answered ${response.status}`);

  return (
    <ListPage
      header={{
        breadcrumb: [{ label: "Teams" }],
        title: "Teams",
        meta: "Servers, instances and members belong to a team",
        actions: { primary: { label: "New team", href: "/teams/new" } },
      }}
    >
      <TeamsList
        teams={teams.map(({ id, name, role, baseDomain }) => ({ id, name, role, baseDomain }))}
        total={totalOf(response)}
        searching={search !== undefined}
      />
    </ListPage>
  );
}
