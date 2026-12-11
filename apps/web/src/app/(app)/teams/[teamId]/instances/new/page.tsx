import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { Suspense } from "react";
import { FormSection } from "@/components/kit/form-section";
import { FormPage } from "@/components/kit/form-page";
import { PageSkeleton } from "@/components/kit/page-skeleton";
import { NewInstanceForm } from "@/components/new-instance";
import { serverApi } from "@/lib/api/client";
import { getTeam } from "@/lib/current-user";
import { canManageInstances } from "@/lib/roles";

export const metadata: Metadata = { title: "New instance" };

type Props = Pick<PageProps<"/teams/[teamId]/instances/new">, "params">;

export default function NewInstancePage({ params }: Props) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <New params={params} />
    </Suspense>
  );
}

async function New({ params }: Props) {
  const team = await getTeam((await params).teamId);
  const breadcrumb = [{ label: "Instances", href: `/teams/${team.id}/instances` }, { label: "New instance" }];
  if (!canManageInstances(team.role)) {
    return (
      <FormPage bar={{ breadcrumb }} title="New instance" description="Only owners and admins can create instances." />
    );
  }
  // The select offers every ready server: an instance can only be created on one.
  const { data: servers = [] } = await serverApi((await cookies()).toString()).GET("/teams/{teamId}/servers", {
    params: { path: { teamId: team.id }, query: { status: "ready", limit: 100 } },
  });
  if (servers.length === 0) {
    return (
      <FormPage bar={{ breadcrumb }} title="New instance">
        <FormSection title="A ready server first">
          <p>
            An instance runs on one of the team&apos;s servers, once Zillsh has bootstrapped it.{" "}
            <Link href={`/teams/${team.id}/servers`} className="font-medium text-primary hover:underline">
              Add or bootstrap a server
            </Link>{" "}
            first.
          </p>
        </FormSection>
      </FormPage>
    );
  }
  return (
    <NewInstanceForm
      teamId={team.id}
      breadcrumb={breadcrumb}
      servers={servers.map(({ id, name }) => ({ id, name }))}
      baseDomain={team.baseDomain}
    />
  );
}
