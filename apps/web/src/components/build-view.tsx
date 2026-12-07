"use client";

import { useEffect, useRef, useState } from "react";
import { LogPanel } from "@/components/log-panel";
import { RunStatus } from "@/components/status";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";

type Build = components["schemas"]["BuildLogDto"];

/**
 * A build's details and log. While its run is queued or running it asks the
 * API once a second for the log after what it has (docs/api/logs.md).
 */
export function BuildView({
  teamId,
  projectId,
  initialBuild,
}: {
  teamId: string;
  projectId: string;
  initialBuild: Build;
}) {
  const [build, setBuild] = useState(initialBuild);
  const logLength = useRef(initialBuild.logLength);
  const active = build.status === "queued" || build.status === "running";
  const buildId = initialBuild.id;

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    (async () => {
      // One request at a time, so a part of the log never arrives twice.
      while (!stopped) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        if (stopped) break;
        const { data } = await api
          .GET("/teams/{teamId}/projects/{projectId}/builds/{buildId}", {
            params: {
              path: { teamId, projectId, buildId },
              query: { logOffset: String(logLength.current) },
            },
          })
          .catch(() => ({ data: undefined })); // a missed poll is retried by the next
        if (stopped || !data) continue;
        logLength.current = data.logLength;
        setBuild((previous) => ({ ...data, log: previous.log + data.log }));
      }
    })();
    return () => {
      stopped = true;
    };
  }, [active, teamId, projectId, buildId]);

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">
            Build of <span className="font-mono">{build.branch}</span>
          </h1>
          <RunStatus status={build.status} />
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Commit</dt>
          <dd>
            {build.commit ? (
              <>
                <span className="font-mono">{build.commit.slice(0, 12)}</span>
                {build.commitMessage && ` ${build.commitMessage}`}
              </>
            ) : (
              "The branch's head, known once the build fetches it"
            )}
          </dd>
          <dt className="text-muted-foreground">Trigger</dt>
          <dd>{build.trigger === "push" ? "A push" : "Deployed by hand"}</dd>
        </dl>
      </div>
      <LogPanel log={build.log} label="Build log" />
    </div>
  );
}
