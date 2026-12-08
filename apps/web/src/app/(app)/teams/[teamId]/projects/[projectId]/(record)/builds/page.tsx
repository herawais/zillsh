import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { BuildsList } from "@/components/builds-list";
import { SectionSkeleton } from "@/components/kit/page-skeleton";
import { serverApi } from "@/lib/api/client";
import { duration, timeAgo } from "@/lib/format";
import { requestTime } from "@/lib/request-time";

export const metadata: Metadata = { title: "Builds" };

type Params = Pick<PageProps<"/teams/[teamId]/projects/[projectId]/builds">, "params">;

export default function BuildsPage({ params }: Params) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <Builds params={params} />
    </Suspense>
  );
}

async function Builds({ params }: Params) {
  const { teamId, projectId } = await params;
  const { data: builds, response } = await serverApi((await cookies()).toString()).GET(
    "/teams/{teamId}/projects/{projectId}/builds",
    { params: { path: { teamId, projectId } } },
  );
  if (!builds) throw new Error(`GET builds answered ${response.status}`);
  const now = await requestTime();
  const base = `/teams/${teamId}/projects/${projectId}`;
  return (
    <BuildsList
      builds={builds.map((build) => ({
        id: build.id,
        href: `${base}/builds/${build.id}`,
        branch: build.branch,
        commit: build.commit?.slice(0, 7) ?? null,
        commitMessage: build.commitMessage,
        trigger: build.trigger,
        status: build.status,
        queued: timeAgo(build.createdAt, now),
        took: build.startedAt && build.finishedAt ? duration(build.startedAt, build.finishedAt) : null,
      }))}
    />
  );
}
