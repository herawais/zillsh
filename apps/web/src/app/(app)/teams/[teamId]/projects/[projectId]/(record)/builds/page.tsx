import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { BuildsList } from "@/components/builds-list";
import { SectionSkeleton } from "@/components/kit/page-skeleton";
import { statusWords } from "@/components/kit/status-pill";
import { serverApi } from "@/lib/api/client";
import { duration, timeAgo } from "@/lib/format";
import { pageOf, totalOf } from "@/lib/paging";
import { requestTime } from "@/lib/request-time";

export const metadata: Metadata = { title: "Builds" };

type Params = Pick<PageProps<"/teams/[teamId]/projects/[projectId]/builds">, "params" | "searchParams">;

export default function BuildsPage({ params, searchParams }: Params) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <Builds params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Builds({ params, searchParams }: Params) {
  const [{ teamId, projectId }, { page, q, status }] = await Promise.all([params, searchParams]);
  const { offset, limit } = pageOf(page);
  const search = (Array.isArray(q) ? q[0] : q)?.trim() || undefined;
  // Only the API's statuses; anything else lists them all.
  const statuses = Object.keys(statusWords.build) as (keyof typeof statusWords.build)[];
  const wanted = statuses.find((known) => known === (Array.isArray(status) ? status[0] : status));
  const { data: builds, response } = await serverApi((await cookies()).toString()).GET(
    "/teams/{teamId}/projects/{projectId}/builds",
    { params: { path: { teamId, projectId }, query: { limit, offset, q: search, status: wanted } } },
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
      total={totalOf(response)}
      searching={search !== undefined || wanted !== undefined}
    />
  );
}
