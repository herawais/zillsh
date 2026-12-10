import { useEffect, useState } from "react";
import { api } from "@/lib/api/client";

export type RunLog = { id: string; log: string; done: boolean };

/**
 * A server's run, read once and then every second until it ends, appending only
 * the new part of its log (docs/api/logs.md). Undefined until the first read, and
 * while `runId` is null or `enabled` false.
 */
export function useRunLog(teamId: string, serverId: string, runId: string | null, enabled: boolean): RunLog | undefined {
  const [run, setRun] = useState<RunLog>();

  useEffect(() => {
    if (!enabled || !runId) return;
    let stopped = false;
    void (async () => {
      let log = "";
      let offset = 0;
      // One request at a time, so a part of the log never arrives twice.
      while (!stopped) {
        const { data } = await api
          .GET("/teams/{teamId}/servers/{serverId}/runs/{runId}", {
            params: { path: { teamId, serverId, runId }, query: { logOffset: offset } },
          })
          .catch(() => ({ data: undefined })); // a missed read is retried by the next
        if (stopped) return;
        if (data) {
          log += data.log;
          offset = data.logLength;
          const done = data.status === "success" || data.status === "failed";
          setRun({ id: runId, log, done });
          if (done) return;
        }
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    })();
    return () => {
      stopped = true;
    };
  }, [teamId, serverId, runId, enabled]);

  return run?.id === runId ? run : undefined;
}
