"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ConnectServer, InstallKey, type Run } from "@/components/connect-server";
import { ServerStatus } from "@/components/server-status";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useApiCall } from "@/hooks/use-api-call";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";

type Server = components["schemas"]["ServerDto"];

const runStatus = { queued: "Queued", running: "Running", success: "Succeeded", failed: "Failed" };

const factLabels = [
  ["ubuntuVersion", "Ubuntu"],
  ["postgresVersion", "PostgreSQL"],
  ["nginxVersion", "Nginx"],
  ["uvVersion", "uv"],
] as const;

/**
 * A server's status, facts and latest run. While a run is queued or running it
 * asks the API every 2 seconds, appending only the new part of the log.
 */
export function ServerView({
  teamId,
  initialServer,
  initialRun,
  canManage,
}: {
  teamId: string;
  initialServer: Server;
  initialRun: Run | null;
  canManage: boolean;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const bootstrap = useApiCall();
  const remove = useApiCall();
  const [server, setServer] = useState(initialServer);
  const [run, setRun] = useState(initialRun);
  // Read by the polling loop, which must not restart on every new line.
  const polled = useRef({ runId: initialRun?.id, logLength: initialRun?.logLength ?? 0 });
  const log = useRef<HTMLPreElement>(null);
  const followLog = useRef(true);
  const serverId = initialServer.id;
  const active =
    server.status === "bootstrapping" || run?.status === "queued" || run?.status === "running";

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    const path = { teamId, serverId };

    async function poll() {
      const latest = await api.GET("/teams/{teamId}/servers/{serverId}", { params: { path } });
      if (stopped || !latest.data) return;
      setServer(latest.data);
      const runId = latest.data.latestRun?.id;
      if (!runId) return;
      const sameRun = runId === polled.current.runId;
      const next = await api.GET("/teams/{teamId}/servers/{serverId}/runs/{runId}", {
        params: {
          path: { ...path, runId },
          query: { logOffset: String(sameRun ? polled.current.logLength : 0) },
        },
      });
      if (stopped || !next.data) return;
      const fetched = next.data;
      polled.current = { runId, logLength: fetched.logLength };
      setRun((previous) => (sameRun && previous ? { ...fetched, log: previous.log + fetched.log } : fetched));
    }

    // One request at a time, 2 seconds apart, so log parts never arrive twice.
    (async () => {
      while (!stopped) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        if (!stopped) await poll().catch(() => {}); // a missed poll is retried by the next
      }
    })();
    return () => {
      stopped = true;
    };
  }, [active, teamId, serverId]);

  // Follow new lines, unless the reader has scrolled up.
  useEffect(() => {
    if (log.current && followLog.current) log.current.scrollTop = log.current.scrollHeight;
  }, [run?.log]);

  function started(newRun: Run) {
    polled.current = { runId: newRun.id, logLength: newRun.logLength };
    setRun(newRun);
    setServer((current) => ({ ...current, status: "bootstrapping" }));
  }

  return (
    <div className="max-w-3xl space-y-6">
      <div className="space-y-2">
        <Link
          href={`/teams/${teamId}/servers`}
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          Servers
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">{server.name}</h1>
          <ServerStatus status={server.status} />
        </div>
        <p className="font-mono text-sm text-muted-foreground">
          {server.user}@{server.host}:{server.port}
        </p>
      </div>

      {canManage && server.hostKeyFingerprint && (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={!hydrated || active || bootstrap.pending}
            onClick={() =>
              bootstrap.run(
                () =>
                  api.POST("/teams/{teamId}/servers/{serverId}/bootstrap", {
                    params: { path: { teamId, serverId } },
                    body: {},
                  }),
                started,
              )
            }
          >
            {bootstrap.pending ? "Starting…" : "Bootstrap again"}
          </Button>
          <AlertDialog>
            <AlertDialogTrigger render={<Button variant="destructive" />} disabled={!hydrated}>
              Delete server
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete {server.name}?</AlertDialogTitle>
                <AlertDialogDescription>
                  Zill forgets this server and its key. Nothing on the server itself changes:
                  remove Zill&apos;s key from its authorized_keys yourself.
                </AlertDialogDescription>
              </AlertDialogHeader>
              {remove.error && (
                <p role="alert" className="text-sm text-destructive">
                  {remove.error}
                </p>
              )}
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  variant="destructive"
                  disabled={remove.pending}
                  onClick={() =>
                    remove.run(
                      () =>
                        api.DELETE("/teams/{teamId}/servers/{serverId}", {
                          params: { path: { teamId, serverId } },
                        }),
                      () => {
                        router.push(`/teams/${teamId}/servers`);
                        router.refresh();
                      },
                    )
                  }
                >
                  {remove.pending ? "Deleting…" : "Delete"}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      )}
      {bootstrap.error && (
        <Alert variant="destructive">
          <AlertDescription>{bootstrap.error}</AlertDescription>
        </Alert>
      )}

      {server.facts && (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Facts</h2>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
              {factLabels.map(([key, label]) => (
                <div key={key} className="contents">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="font-mono">{server.facts?.[key] ?? "unknown"}</dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>
              Latest run{run && `: ${run.playbook}, ${runStatus[run.status].toLowerCase()}`}
            </h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {run ? (
            <pre
              ref={log}
              tabIndex={0}
              aria-label="Run log"
              onScroll={(event) => {
                const panel = event.currentTarget;
                followLog.current = panel.scrollHeight - panel.scrollTop - panel.clientHeight < 24;
              }}
              className="max-h-96 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs whitespace-pre-wrap"
            >
              {run.log || "Waiting for output…"}
            </pre>
          ) : (
            <p className="text-sm text-muted-foreground">No runs yet.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Connection</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm">
            {server.hostKeyFingerprint ? (
              <>
                Trusted host key: <span className="font-mono">{server.hostKeyFingerprint}</span>
              </>
            ) : (
              "The host key is not confirmed yet."
            )}
          </p>
          <InstallKey server={server} />
        </CardContent>
      </Card>

      {canManage && !server.hostKeyFingerprint && (
        <ConnectServer teamId={teamId} server={server} onBootstrapped={started} />
      )}
    </div>
  );
}
