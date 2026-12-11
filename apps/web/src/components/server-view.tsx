"use client";

import { House, Play, Terminal, Trash2, User } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { DeleteServerDialog } from "@/components/delete-server-dialog";
import { DangerZone } from "@/components/kit/danger-zone";
import { FormSection } from "@/components/kit/form-section";
import { PageContent } from "@/components/kit/page-content";
import { Panel } from "@/components/kit/panel";
import { RecordPage } from "@/components/kit/record-page";
import { StatusPill, statusWords } from "@/components/kit/status-pill";
import { LogPanel } from "@/components/log-panel";
import { ServerMetrics } from "@/components/metrics";
import { ConnectServer, InstallKey, type Run } from "@/components/connect-server";
import { CopyField } from "@/components/copy-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useApiCall } from "@/hooks/use-api-call";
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
 * A server's status, facts and latest run, then its runs (`runs`, rendered by the
 * page). While a run is queued or running it asks the API every 2 seconds,
 * appending only the new part of the log.
 */
export function ServerView({
  team,
  initialServer,
  initialRun,
  runs,
  canManage,
}: {
  team: { id: string };
  initialServer: Server;
  initialRun: Run | null;
  /** The page of the server's runs, with its toolbar. */
  runs?: ReactNode;
  canManage: boolean;
}) {
  const teamId = team.id;
  const bootstrap = useApiCall();
  const [deleting, setDeleting] = useState(false);
  const [server, setServer] = useState(initialServer);
  const [run, setRun] = useState(initialRun);
  // Read by the polling loop, which must not restart on every new line.
  const polled = useRef({ runId: initialRun?.id, logLength: initialRun?.logLength ?? 0 });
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
          query: { logOffset: sameRun ? polled.current.logLength : 0 },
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

  function started(newRun: Run) {
    polled.current = { runId: newRun.id, logLength: newRun.logLength };
    setRun(newRun);
    setServer((current) => ({ ...current, status: "bootstrapping" }));
  }

  function bootstrapAgain() {
    bootstrap.run(
      () =>
        api.POST("/teams/{teamId}/servers/{serverId}/bootstrap", {
          params: { path: { teamId, serverId } },
          body: {},
        }),
      started,
    );
  }

  // Bootstrapping again needs the host key trusted; adding it is the connection steps below.
  const deleteItem = { label: "Delete server…", icon: Trash2, destructive: true, onClick: () => setDeleting(true) };
  const actions = !canManage
    ? undefined
    : server.hostKeyFingerprint
      ? {
          primary: {
            label: bootstrap.pending ? "Starting…" : "Bootstrap again",
            icon: Play,
            onClick: bootstrapAgain,
            disabled: active || bootstrap.pending,
          },
          menu: [deleteItem],
        }
      : { menu: [deleteItem] };

  return (
    <RecordPage
      bar={{ breadcrumb: [{ label: "Servers", href: `/teams/${teamId}/servers` }, { label: server.name }], actions }}
      header={{
        title: server.name,
        pills: <StatusPill status={statusWords.server[server.status]} />,
        properties: server.thisServer
          ? [
              { icon: House, label: "Where", value: "This server (where Zillsh runs)" },
              { icon: User, label: "User", value: server.user },
            ]
          : [
              {
                icon: Terminal,
                label: "SSH",
                value: (
                  <span className="font-mono text-mono">
                    {server.user}@{server.host}:{server.port}
                  </span>
                ),
              },
            ],
      }}
    >
      <PageContent>
        {bootstrap.error && (
          <Alert variant="destructive">
            <AlertDescription>{bootstrap.error}</AlertDescription>
          </Alert>
        )}

        {server.facts && (
          <Panel title="Facts">
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">
              {factLabels.map(([key, label]) => (
                <div key={key} className="contents">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="font-mono text-mono">{server.facts?.[key] ?? "unknown"}</dd>
                </div>
              ))}
            </dl>
          </Panel>
        )}

        {server.facts && <ServerMetrics teamId={teamId} serverId={serverId} />}

        <Panel title={`Latest run${run ? `: ${run.playbook}, ${runStatus[run.status].toLowerCase()}` : ""}`}>
          {run ? <LogPanel log={run.log} label="Run log" /> : <p className="text-muted-foreground">No runs yet.</p>}
        </Panel>
      </PageContent>

      {runs}

      <div>
        <FormSection title="Connection">
          <p>
            {server.hostKeyFingerprint ? (
              <>
                Trusted host key: <span className="font-mono">{server.hostKeyFingerprint}</span>
              </>
            ) : (
              "The host key is not confirmed yet."
            )}
          </p>
          {server.thisServer ? (
            <>
              <CopyField label="Zillsh's public key" value={server.publicKey} />
              <p className="text-xs text-muted-foreground">
                Zillsh&apos;s installer installed this key on the machine Zillsh runs on.
              </p>
            </>
          ) : (
            <InstallKey server={server} />
          )}
        </FormSection>

        {canManage && !server.hostKeyFingerprint && (
          <ConnectServer teamId={teamId} server={server} onBootstrapped={started} />
        )}

        {canManage && (
          <DangerZone
            items={[
              {
                title: "Delete server",
                description: `Zillsh forgets ${server.name} and its key. Nothing on the server itself changes.`,
                action: <DeleteServerDialog teamId={teamId} server={server} trigger="Delete server…" />,
              },
            ]}
          />
        )}
      </div>
      {canManage && (
        <DeleteServerDialog teamId={teamId} server={server} open={deleting} onOpenChange={setDeleting} />
      )}
    </RecordPage>
  );
}
