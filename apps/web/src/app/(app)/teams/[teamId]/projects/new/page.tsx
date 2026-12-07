import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { Suspense } from "react";
import { NewProject } from "@/components/new-project";
import { Skeleton } from "@/components/ui/skeleton";
import { serverApi } from "@/lib/api/client";
import { getTeam } from "@/lib/current-user";
import { canManageProjects } from "@/lib/roles";

export const metadata: Metadata = { title: "New project" };

export default function NewProjectPage({ params }: PageProps<"/teams/[teamId]/projects/new">) {
  return (
    <Suspense fallback={<Skeleton className="h-96 max-w-2xl" />}>
      <New params={params} />
    </Suspense>
  );
}

async function New({ params }: Pick<PageProps<"/teams/[teamId]/projects/new">, "params">) {
  const team = await getTeam((await params).teamId);
  if (!canManageProjects(team.role)) {
    return <p className="text-muted-foreground">Only owners and admins can create projects.</p>;
  }
  const { data: servers = [] } = await serverApi((await cookies()).toString()).GET(
    "/teams/{teamId}/servers",
    { params: { path: { teamId: team.id } } },
  );
  if (servers.length === 0) {
    return (
      <p className="text-muted-foreground">
        A project&apos;s instances run on one of the team&apos;s servers.{" "}
        <Link href={`/teams/${team.id}/servers/new`} className="text-foreground underline underline-offset-4">
          Add a server
        </Link>{" "}
        first.
      </p>
    );
  }
  return (
    <NewProject
      teamId={team.id}
      servers={servers.map(({ id, name, status }) => ({ id, name, status }))}
      hasBaseDomain={team.baseDomain !== null}
    />
  );
}
