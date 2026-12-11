import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { AddServer } from "@/components/add-server";
import { FormPage } from "@/components/kit/form-page";
import { PageSkeleton } from "@/components/kit/page-skeleton";
import { serverApi } from "@/lib/api/client";
import { getTeam } from "@/lib/current-user";
import { canManageServers } from "@/lib/roles";

export const metadata: Metadata = { title: "Add server" };

export default function NewServerPage({ params }: PageProps<"/teams/[teamId]/servers/new">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <NewServer params={params} />
    </Suspense>
  );
}

async function NewServer({ params }: Pick<PageProps<"/teams/[teamId]/servers/new">, "params">) {
  const team = await getTeam((await params).teamId);
  const breadcrumb = [{ label: "Servers", href: `/teams/${team.id}/servers` }, { label: "Add server" }];
  if (!canManageServers(team.role)) {
    return <FormPage bar={{ breadcrumb }} title="Add server" description="Only owners and admins can add servers." />;
  }
  // Whether Zillsh's installer allowed adding the machine Zillsh runs on.
  const { data: thisServer } = await serverApi((await cookies()).toString()).GET("/teams/{teamId}/this-server", {
    params: { path: { teamId: team.id } },
  });
  return <AddServer teamId={team.id} breadcrumb={breadcrumb} thisServer={thisServer} />;
}
