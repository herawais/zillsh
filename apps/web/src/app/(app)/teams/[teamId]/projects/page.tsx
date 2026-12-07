import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { Suspense } from "react";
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
import { canManageProjects } from "@/lib/roles";

export const metadata: Metadata = { title: "Projects" };

export default function ProjectsPage({ params }: PageProps<"/teams/[teamId]/projects">) {
  return (
    <Suspense fallback={<Skeleton className="h-48 max-w-4xl" />}>
      <Projects params={params} />
    </Suspense>
  );
}

async function Projects({ params }: Pick<PageProps<"/teams/[teamId]/projects">, "params">) {
  const { teamId } = await params;
  const team = await getTeam(teamId);
  const client = serverApi((await cookies()).toString());
  const inTeam = { params: { path: { teamId } } };
  const [projects, servers] = await Promise.all([
    client.GET("/teams/{teamId}/projects", inTeam),
    client.GET("/teams/{teamId}/servers", inTeam),
  ]);
  if (!projects.data) throw new Error(`GET projects answered ${projects.response.status}`);
  const serverName = new Map(servers.data?.map((server) => [server.id, server.name]));

  return (
    <div className="max-w-4xl space-y-4">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">Projects</h1>
        {canManageProjects(team.role) && (
          <Link href={`/teams/${teamId}/projects/new`} className={buttonVariants()}>
            New project
          </Link>
        )}
      </div>
      {projects.data.length === 0 ? (
        <p className="text-muted-foreground">No projects yet.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Repository</TableHead>
              <TableHead>Odoo</TableHead>
              <TableHead>Server</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {projects.data.map((project) => (
              <TableRow key={project.id}>
                <TableCell className="font-medium">
                  <Link
                    href={`/teams/${teamId}/projects/${project.id}`}
                    className="underline-offset-4 hover:underline"
                  >
                    {project.name}
                  </Link>
                </TableCell>
                <TableCell className="font-mono text-xs">{project.gitUrl}</TableCell>
                <TableCell>{project.odooVersion}</TableCell>
                <TableCell>{serverName.get(project.serverId) ?? "unknown"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
