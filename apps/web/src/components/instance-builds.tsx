import { cookies } from "next/headers";
import { BuildsList } from "@/components/builds-list";
import { statusWords } from "@/components/kit/status-pill";
import { serverApi } from "@/lib/api/client";
import { duration, timeAgo } from "@/lib/format";
import { getInstance } from "@/lib/instance";
import { pageOf, totalOf } from "@/lib/paging";
import { requestTime } from "@/lib/request-time";

/** One value of a search parameter. */
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/**
 * An instance's Builds tab: a page of its branch's builds, newest first, searched
 * and filtered by status on the server, as the project's Builds tab; each opens its log.
 */
export async function InstanceBuilds({
  teamId,
  projectId,
  instanceId,
  query,
}: {
  teamId: string;
  projectId: string;
  instanceId: string;
  /** The page's ?page=, ?q= and ?status=. */
  query: Record<string, string | string[] | undefined>;
}) {
  const instance = await getInstance(teamId, projectId, instanceId);
  const { offset, limit } = pageOf(query.page);
  const search = one(query.q)?.trim() || undefined;
  // Only the API's statuses; anything else lists them all.
  const statuses = Object.keys(statusWords.build) as (keyof typeof statusWords.build)[];
  const wanted = statuses.find((known) => known === one(query.status));
  const { data: builds, response } = await serverApi((await cookies()).toString()).GET(
    "/teams/{teamId}/projects/{projectId}/builds",
    {
      params: {
        path: { teamId, projectId },
        query: { branch: instance.branch, limit, offset, q: search, status: wanted },
      },
    },
  );
  if (!builds) throw new Error(`GET builds answered ${response.status}`);
  const now = await requestTime();

  return (
    <BuildsList
      builds={builds.map((build) => ({
        id: build.id,
        href: `/teams/${teamId}/projects/${projectId}/builds/${build.id}`,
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
