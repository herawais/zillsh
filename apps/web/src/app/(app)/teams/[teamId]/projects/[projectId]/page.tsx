import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AutoRefresh } from "@/components/auto-refresh";
import { BranchMenu } from "@/components/branch-menu";
import { CopyField } from "@/components/copy-field";
import { DeployButton, DeployForm } from "@/components/deploy-controls";
import { byStage, StageBadge } from "@/components/stage";
import { InstanceStatus, RunStatus } from "@/components/status";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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

export const metadata: Metadata = { title: "Project" };

type Params = Pick<PageProps<"/teams/[teamId]/projects/[projectId]">, "params">;

export default function ProjectPage({ params }: Params) {
  return (
    <Suspense fallback={<Skeleton className="h-96 max-w-4xl" />}>
      <Project params={params} />
    </Suspense>
  );
}

async function Project({ params }: Params) {
  const { teamId, projectId } = await params;
  const team = await getTeam(teamId);
  const client = serverApi((await cookies()).toString());
  const path = { teamId, projectId };
  const [project, builds] = await Promise.all([
    client.GET("/teams/{teamId}/projects/{projectId}", { params: { path } }),
    client.GET("/teams/{teamId}/projects/{projectId}/builds", { params: { path } }),
  ]);
  if (project.response.status === 400 || project.response.status === 404) notFound();
  if (!project.data) throw new Error(`GET project answered ${project.response.status}`);
  const { data: server } = await client.GET("/teams/{teamId}/servers/{serverId}", {
    params: { path: { teamId, serverId: project.data.serverId } },
  });

  const branches = byStage(project.data.branches);
  const production = branches.find((branch) => branch.stage === "production")?.name ?? null;
  const recent = (builds.data ?? []).slice(0, 10);
  const canDeploy = canManageProjects(team.role);
  const base = `/teams/${teamId}/projects/${projectId}`;
  // While something changes on its own, show it as it happens.
  const changing =
    branches.some((branch) => branch.instance?.status === "deploying" || branch.instance?.status === "removing") ||
    recent.some((build) => build.status === "queued" || build.status === "running");

  return (
    <div className="max-w-4xl space-y-8">
      {changing && <AutoRefresh every={2000} />}
      <div className="space-y-2">
        <Link
          href={`/teams/${teamId}/projects`}
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          Projects
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">{project.data.name}</h1>
        <p className="text-sm text-muted-foreground">
          <span className="font-mono">{project.data.gitUrl}</span>, Odoo {project.data.odooVersion}
          , on {server?.name ?? "an unknown server"}
        </p>
      </div>

      <section className="space-y-4">
        <h2 className="text-lg font-semibold">Branches</h2>
        {branches.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No branches yet. Deploy one below, or push to the repository.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Branch</TableHead>
                <TableHead>Stage</TableHead>
                <TableHead>Instance</TableHead>
                <TableHead>Latest build</TableHead>
                {canDeploy && (
                  <TableHead>
                    <span className="sr-only">Actions</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {branches.map((branch) => (
                <TableRow key={branch.name} className={branch.stage === "production" ? "bg-muted/50" : undefined}>
                  <TableCell className="font-mono">
                    {branch.instance ? (
                      <Link
                        href={`${base}/instances/${branch.instance.id}`}
                        className="underline-offset-4 hover:underline"
                      >
                        {branch.name}
                      </Link>
                    ) : (
                      branch.name
                    )}
                  </TableCell>
                  <TableCell>
                    <StageBadge stage={branch.stage} />
                  </TableCell>
                  <TableCell>
                    {branch.instance ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <InstanceStatus status={branch.instance.status} />
                        <a
                          href={branch.instance.url}
                          target="_blank"
                          rel="noreferrer"
                          className="font-mono text-xs underline-offset-4 hover:underline"
                        >
                          {branch.instance.hostname}
                        </a>
                      </div>
                    ) : (
                      <span className="text-muted-foreground">None</span>
                    )}
                  </TableCell>
                  <TableCell>
                    {branch.latestBuild ? (
                      <div className="flex items-center gap-2">
                        <RunStatus status={branch.latestBuild.status} />
                        <Link
                          href={`${base}/builds/${branch.latestBuild.id}`}
                          className="font-mono text-xs underline-offset-4 hover:underline"
                        >
                          {branch.latestBuild.commit?.slice(0, 7) ?? "log"}
                        </Link>
                      </div>
                    ) : (
                      <span className="text-muted-foreground">None</span>
                    )}
                  </TableCell>
                  {canDeploy && (
                    <TableCell className="text-right">
                      <DeployButton teamId={teamId} projectId={projectId} branch={branch.name} />
                      <BranchMenu
                        teamId={teamId}
                        projectId={projectId}
                        branch={branch.name}
                        stage={branch.stage}
                        role={team.role}
                        production={production}
                      />
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {canDeploy && <DeployForm teamId={teamId} projectId={projectId} />}
      </section>

      <section className="space-y-4">
        <h2 className="text-lg font-semibold">Builds</h2>
        {recent.length === 0 ? (
          <p className="text-sm text-muted-foreground">No builds yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Branch</TableHead>
                <TableHead>Commit</TableHead>
                <TableHead>Trigger</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {recent.map((build) => (
                <TableRow key={build.id}>
                  <TableCell className="font-mono">{build.branch}</TableCell>
                  <TableCell className="max-w-64 truncate">
                    <Link href={`${base}/builds/${build.id}`} className="underline-offset-4 hover:underline">
                      <span className="font-mono text-xs">{build.commit?.slice(0, 7) ?? "pending"}</span>
                      {build.commitMessage && ` ${build.commitMessage}`}
                    </Link>
                  </TableCell>
                  <TableCell>{build.trigger === "push" ? "Push" : "Manual"}</TableCell>
                  <TableCell>
                    <RunStatus status={build.status} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Repository</h2>
          </CardTitle>
          <CardDescription>
            The deploy key lets Zill fetch the repository; the webhook deploys every push. The
            webhook secret was shown once, when the project was created.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <CopyField label="Deploy key" value={project.data.deployKey} />
          <CopyField label="Webhook URL" value={project.data.webhookUrl} />
        </CardContent>
      </Card>
    </div>
  );
}
