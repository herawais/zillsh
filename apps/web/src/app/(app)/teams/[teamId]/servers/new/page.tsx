import type { Metadata } from "next";
import { Suspense } from "react";
import { AddServer } from "@/components/add-server";
import { Skeleton } from "@/components/ui/skeleton";
import { getTeam } from "@/lib/current-user";
import { canManageServers } from "@/lib/roles";

export const metadata: Metadata = { title: "Add server" };

export default function NewServerPage({ params }: PageProps<"/teams/[teamId]/servers/new">) {
  return (
    <Suspense fallback={<Skeleton className="h-96 max-w-2xl" />}>
      <NewServer params={params} />
    </Suspense>
  );
}

async function NewServer({ params }: Pick<PageProps<"/teams/[teamId]/servers/new">, "params">) {
  const team = await getTeam((await params).teamId);
  if (!canManageServers(team.role)) {
    return <p className="text-muted-foreground">Only owners and admins can add servers.</p>;
  }
  return <AddServer teamId={team.id} />;
}
