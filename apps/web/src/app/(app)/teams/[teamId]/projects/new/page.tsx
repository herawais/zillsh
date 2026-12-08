import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { Suspense } from "react";
import { FormSection } from "@/components/kit/form-section";
import { PageHeader } from "@/components/kit/page-header";
import { PageSkeleton } from "@/components/kit/page-skeleton";
import { NewProject } from "@/components/new-project";
import { serverApi } from "@/lib/api/client";
import { getTeam } from "@/lib/current-user";
import { canManageProjects } from "@/lib/roles";

export const metadata: Metadata = { title: "New project" };

export default function NewProjectPage({ params }: PageProps<"/teams/[teamId]/projects/new">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <New params={params} />
    </Suspense>
  );
}

async function New({ params }: Pick<PageProps<"/teams/[teamId]/projects/new">, "params">) {
  const team = await getTeam((await params).teamId);
  const breadcrumb = [
    { label: team.name, href: `/teams/${team.id}` },
    { label: "Projects", href: `/teams/${team.id}/projects` },
    { label: "New project" },
  ];
  if (!canManageProjects(team.role)) {
    return <PageHeader breadcrumb={breadcrumb} title="New project" meta="Only owners and admins can create projects." />;
  }
  const { data: servers = [] } = await serverApi((await cookies()).toString()).GET("/teams/{teamId}/servers", {
    params: { path: { teamId: team.id }, query: { limit: 100 } }, // the select offers every server
  });
  if (servers.length === 0) {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader breadcrumb={breadcrumb} title="New project" />
        <div className="w-full max-w-[720px]">
          <FormSection title="A server first">
            <p>
              A project&apos;s instances run on one of the team&apos;s servers.{" "}
              <Link href={`/teams/${team.id}/servers/new`} className="font-semibold text-primary hover:underline">
                Add a server
              </Link>{" "}
              first.
            </p>
          </FormSection>
        </div>
      </div>
    );
  }
  return (
    <NewProject
      teamId={team.id}
      breadcrumb={breadcrumb}
      servers={servers.map(({ id, name, status }) => ({ id, name, status }))}
      hasBaseDomain={team.baseDomain !== null}
    />
  );
}
