"use client";

import { Boxes, Cloud, Cpu, House, MapPin, Pencil, Play, Terminal, Trash2, User } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CLUSTER_REMOVAL, DeleteServerDialog } from "@/components/delete-server-dialog";
import { EditServerDialog } from "@/components/edit-server-dialog";
import { DangerZone } from "@/components/kit/danger-zone";
import { FailureBanner } from "@/components/kit/failure-banner";
import { FormSection } from "@/components/kit/form-section";
import { PageContent } from "@/components/kit/page-content";
import { Panel } from "@/components/kit/panel";
import { PreviewPill } from "@/components/kit/instance-pills";
import { RecordPage } from "@/components/kit/record-page";
import { serverStatus, StatusPill } from "@/components/kit/status-pill";
import { LogPanel } from "@/components/log-panel";
import { ServerMetrics } from "@/components/metrics";
import { ConnectServer, InstallKey, type Run } from "@/components/connect-server";
import { CopyField } from "@/components/copy-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useApiCall } from "@/hooks/use-api-call";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";
import { CLUSTER_PLACE, fileLocksText } from "@/lib/cluster";
import { PROVIDER_NAMES } from "@/lib/providers";
import { creationError, runFailure } from "@/lib/run-failure";

type Server = components["schemas"]["ServerDto"];

const runStatus = { queued: "Queued", running: "Running", success: "Succeeded", failed: "Failed" };

const factLabels = [
  ["ubuntuVersion", "Ubuntu"],
  ["postgresVersion", "PostgreSQL"],
  ["nginxVersion", "Nginx"],
  ["uvVersion", "uv"],
] as const;

const clusterFactLabels = [
  ["kubernetesVersion", "Kubernetes"],
  ["cloudnativepgVersion", "CloudNativePG"],
  ["postgresVersion", "PostgreSQL"],
] as const;

/**
 * A server's status, facts and latest run, then its runs (`runs`, rendered by the
 * page). While a run is queued or running it asks the API every 2 seconds,
 * appending only the new part of the log.
 *
 * Owners and admins edit it (Edit, in the page header): a new connection makes it
 * New, without a trusted key, so the steps of a new server follow below. When
 * its last bootstrap failed, a banner at the top says where and why, with Retry
 * (Bootstrap again) for them.
 *
 * A server Zillsh created at a provider (M23) shows the provider, region and
 * size, and its `server_create` run until the bootstrap that follows it. Until
 * that creation succeeds it can't be edited, and Retry creates again, from
 * where it stopped. Zillsh put its key there itself: there's no command to run.
 *
 * The cluster Zillsh runs in (decision 0017) has a check in place of a
 * bootstrap, with Check again, and no address, key or metrics.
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
  const router = useRouter();
  const hydrated = useHydrated();
  const bootstrap = useApiCall();
  const [deleting, setDeleting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [server, setServer] = useState(initialServer);
  const [run, setRun] = useState(initialRun);
  // Read by the polling loop, which must not restart on every new line.
  const polled = useRef({ runId: initialRun?.id, logLength: initialRun?.logLength ?? 0 });
  const serverId = initialServer.id;
  const active =
    server.status === "creating" ||
    server.status === "bootstrapping" ||
    run?.status === "queued" ||
    run?.status === "running";
  const provider = server.provider ? PROVIDER_NAMES[server.provider] : null;
  const cluster = server.kind === "cluster";
  // Its creation hasn't succeeded yet: the bootstrap, its next run, is queued only then.
  const creation = provider !== null && run?.playbook === "server_create";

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
    setNotice(undefined);
    setRun(newRun);
    // Retry on a created server whose creation failed creates again (T-110).
    setServer((current) => ({ ...current, status: newRun.playbook === "server_create" ? "creating" : "bootstrapping" }));
  }

  function edited(saved: Server) {
    const reconnect = saved.host !== server.host || saved.port !== server.port || saved.user !== server.user;
    setServer(saved);
    setNotice(
      reconnect
        ? `${saved.name} is saved. Check the connection below to confirm its new host key, then bootstrap it.`
        : `${saved.name} is saved.`,
    );
    router.refresh(); // the sidebar, the lists and the crumbs follow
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
  const deleteLabel = cluster ? "Remove cluster…" : "Delete server…";
  const deleteItem = { label: deleteLabel, icon: Trash2, destructive: true, onClick: () => setDeleting(true) };
  const edit = { label: "Edit", icon: Pencil, onClick: () => setEditing(true) };
  // The API refuses to edit a created server until its creation succeeds.
  const secondary = creation ? [] : [edit];
  const actions = !canManage
    ? undefined
    : server.hostKeyFingerprint || cluster
      ? {
          secondary,
          primary: {
            label: bootstrap.pending ? "Starting…" : creation ? "Retry creation" : cluster ? "Check again" : "Bootstrap again",
            icon: Play,
            onClick: bootstrapAgain,
            disabled: active || bootstrap.pending,
          },
          menu: [deleteItem],
        }
      : { secondary, menu: [deleteItem] };

  // The last bootstrap, check or creation failed, and the server still trusts a key, so it can run again.
  const failed = run?.status === "failed" && (server.hostKeyFingerprint || cluster) && !active;
  const failure = failed && ["server_bootstrap", "cluster_check"].includes(run.playbook) ? runFailure(run.log) : null;
  const creationFailure = failed && creation ? creationError(run.log) : null;

  const ssh = {
    icon: Terminal,
    label: "SSH",
    value: (
      <span className="font-mono text-mono">
        {server.user}@{server.host}:{server.port}
      </span>
    ),
  };

  return (
    <RecordPage
      header={{
        breadcrumb: [{ label: "Servers", href: `/teams/${teamId}/servers` }, { label: server.name }],
        actions,
        pills: (
          <>
            <StatusPill status={serverStatus(server)} />
            {cluster && <PreviewPill />}
          </>
        ),
        properties: cluster
          ? [{ icon: Boxes, label: "Where", value: CLUSTER_PLACE }]
          : server.thisServer
            ? [
                { icon: House, label: "Where", value: "This server (where Zillsh runs)" },
                { icon: User, label: "User", value: server.user },
              ]
            : provider
              ? [
                  { icon: Cloud, label: "Provider", value: provider },
                  { icon: MapPin, label: "Region", value: server.region },
                  { icon: Cpu, label: "Size", value: server.size },
                  // Its address comes once its machine runs.
                  ...(server.host ? [ssh] : []),
                ]
              : [ssh],
      }}
    >
      {creationFailure && (
        <FailureBanner
          title={`Creating ${server.name} at ${provider} failed`}
          error={creationFailure}
          action={
            canManage && (
              <Button type="button" variant="outline" disabled={!hydrated || bootstrap.pending} onClick={bootstrapAgain}>
                {bootstrap.pending ? "Retrying…" : "Retry"}
              </Button>
            )
          }
        />
      )}
      {failure && (
        <FailureBanner
          title={cluster ? "The last check failed" : "The last bootstrap failed"}
          step={failure.step}
          error={failure.error}
          action={
            canManage && (
              <Button type="button" variant="outline" disabled={!hydrated || bootstrap.pending} onClick={bootstrapAgain}>
                {bootstrap.pending ? "Retrying…" : "Retry"}
              </Button>
            )
          }
        />
      )}
      <PageContent>
        {notice && (
          <p role="status" className="text-muted-foreground">
            {notice}
          </p>
        )}
        {bootstrap.error && (
          <Alert variant="destructive">
            <AlertDescription>{bootstrap.error}</AlertDescription>
          </Alert>
        )}

        {server.facts && (
          <Panel title="Facts">
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">
              {(cluster ? clusterFactLabels : factLabels).map(([key, label]) => (
                <div key={key} className="contents">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="font-mono text-mono">{server.facts?.[key] ?? "unknown"}</dd>
                </div>
              ))}
              {cluster && (
                <div className="contents">
                  <dt className="text-muted-foreground">File locks</dt>
                  <dd>{fileLocksText(server.facts.fileLocks)}</dd>
                </div>
              )}
            </dl>
          </Panel>
        )}

        {server.facts && !cluster && <ServerMetrics teamId={teamId} serverId={serverId} />}

        <Panel title={`Latest run${run ? `: ${run.playbook}, ${runStatus[run.status].toLowerCase()}` : ""}`}>
          {run ? <LogPanel log={run.log} label="Run log" /> : <p className="text-muted-foreground">No runs yet.</p>}
        </Panel>
      </PageContent>

      {runs}

      {!cluster && (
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
              <CopyField label="Zillsh's public key" value={server.publicKey ?? ""} />
              <p className="text-xs text-muted-foreground">
                Zillsh&apos;s installer installed this key on the machine Zillsh runs on.
              </p>
            </>
          ) : provider ? (
            <>
              <CopyField label="Zillsh's public key" value={server.publicKey ?? ""} />
              <p className="text-xs text-muted-foreground">
                Zillsh made this key and the host key for this server, and gave both to its machine at {provider} when it
                created it.
              </p>
            </>
          ) : (
            <InstallKey server={server} />
          )}
        </FormSection>
      )}

      {canManage && !cluster && !server.hostKeyFingerprint && (
        // A new connection starts the steps again, without the key scanned for the old one.
        <ConnectServer
          key={`${server.user}@${server.host}:${server.port}`}
          teamId={teamId}
          server={server}
          onBootstrapped={started}
        />
      )}

      {canManage && (
        <DangerZone
          items={[
            {
              title: cluster ? "Remove cluster" : "Delete server",
              description: cluster
                ? CLUSTER_REMOVAL
                : provider
                  ? `Zillsh forgets ${server.name} and its key. Its machine at ${provider} stays unless you delete it too.`
                  : `Zillsh forgets ${server.name} and its key. Nothing on the server itself changes.`,
              action: <DeleteServerDialog teamId={teamId} server={server} trigger={deleteLabel} />,
            },
          ]}
        />
      )}

      {canManage && (
        <>
          <DeleteServerDialog teamId={teamId} server={server} open={deleting} onOpenChange={setDeleting} />
          <EditServerDialog teamId={teamId} server={server} open={editing} onOpenChange={setEditing} onSaved={edited} />
        </>
      )}
    </RecordPage>
  );
}
