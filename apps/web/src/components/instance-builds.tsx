import { cookies } from "next/headers";
import { DataList } from "@/components/kit/data-list";
import { StatusPill, statusWords } from "@/components/kit/status-pill";
import { serverApi } from "@/lib/api/client";
import { duration, timeAgo } from "@/lib/format";
import { getInstance } from "@/lib/instance";
import { requestTime } from "@/lib/request-time";

/** An instance's Builds tab: its branch's builds, newest first; each opens its log. */
export async function InstanceBuilds({
  teamId,
  projectId,
  instanceId,
}: {
  teamId: string;
  projectId: string;
  instanceId: string;
}) {
  const instance = await getInstance(teamId, projectId, instanceId);
  const { data: builds, response } = await serverApi((await cookies()).toString()).GET(
    "/teams/{teamId}/projects/{projectId}/builds",
    { params: { path: { teamId, projectId }, query: { branch: instance.branch } } },
  );
  const now = await requestTime();

  return (
    <DataList
      columns={[
        {
          header: "Commit",
          cell: (build) => (
            <>
              <span className="font-mono text-[13px]">{build.commit?.slice(0, 7) ?? "head"}</span>
              {build.commitMessage && <span className="font-normal"> {build.commitMessage}</span>}
            </>
          ),
        },
        { header: "Status", cell: (build) => <StatusPill status={statusWords.build[build.status]} /> },
        { header: "Trigger", cell: (build) => (build.trigger === "push" ? "Push" : "By hand") },
        { header: "Started", cell: (build) => timeAgo(build.startedAt ?? build.createdAt, now) },
        {
          header: "Duration",
          cell: (build) => (build.startedAt && build.finishedAt ? duration(build.startedAt, build.finishedAt) : "–"),
          align: "end",
        },
      ]}
      rows={builds ?? []}
      rowKey={(build) => build.id}
      rowHref={(build) => `/teams/${teamId}/projects/${projectId}/builds/${build.id}`}
      empty="No builds yet."
      state={response.ok ? undefined : "error"}
    />
  );
}
