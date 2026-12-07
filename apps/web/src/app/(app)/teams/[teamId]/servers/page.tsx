import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { Suspense } from "react";
import { ServerStatus } from "@/components/server-status";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { serverApi } from "@/lib/api/client";
import { getTeam } from "@/lib/current-user";
import { canManageServers } from "@/lib/roles";

export const metadata: Metadata = { title: "Servers" };

export default function ServersPage({ params }: PageProps<"/teams/[teamId]/servers">) {
  return (
    <Suspense fallback={<Skeleton className="h-48 max-w-4xl" />}>
      <Servers params={params} />
    </Suspense>
  );
}

async function Servers({ params }: Pick<PageProps<"/teams/[teamId]/servers">, "params">) {
  const { teamId } = await params;
  const team = await getTeam(teamId);
  const { data: servers, response } = await serverApi((await cookies()).toString()).GET(
    "/teams/{teamId}/servers",
    { params: { path: { teamId } } },
  );
  if (!servers) throw new Error(`GET servers answered ${response.status}`);

  return (
    <div className="max-w-4xl space-y-4">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">Servers</h1>
        {canManageServers(team.role) && (
          <Link href={`/teams/${teamId}/servers/new`} className={buttonVariants()}>
            Add server
          </Link>
        )}
      </div>
      {servers.length === 0 ? (
        <p className="text-muted-foreground">No servers yet.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Address</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {servers.map((server) => (
              <TableRow key={server.id}>
                <TableCell className="font-medium">
                  <Link
                    href={`/teams/${teamId}/servers/${server.id}`}
                    className="underline-offset-4 hover:underline"
                  >
                    {server.name}
                  </Link>
                </TableCell>
                <TableCell className="font-mono text-xs">
                  {server.user}@{server.host}:{server.port}
                </TableCell>
                <TableCell>
                  <ServerStatus status={server.status} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
