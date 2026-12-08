import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage } from "@/components/kit/list-page";
import { PageSkeleton } from "@/components/kit/page-skeleton";
import { TeamsList } from "@/components/teams-list";
import { serverApi } from "@/lib/api/client";

export const metadata: Metadata = { title: "Teams" };

export default function TeamsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Teams />
    </Suspense>
  );
}

// The user's teams, by name. Someone in none is asked here to create one.
async function Teams() {
  const { data: teams, response } = await serverApi((await cookies()).toString()).GET("/teams");
  if (response.status === 401) redirect("/login");
  if (!teams) throw new Error(`GET teams answered ${response.status}`);

  return (
    <ListPage
      header={{
        breadcrumb: [{ label: "Teams" }],
        title: "Teams",
        meta: "Servers, projects and members belong to a team",
        actions: { primary: { label: "New team", href: "/teams/new" } },
      }}
    >
      <TeamsList teams={teams.map(({ id, name, role, baseDomain }) => ({ id, name, role, baseDomain }))} />
    </ListPage>
  );
}
