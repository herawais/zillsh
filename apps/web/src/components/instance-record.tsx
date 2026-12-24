"use client";

import {
  ArrowUpRight,
  Copy,
  DatabaseBackup,
  Globe,
  Layers,
  LogIn,
  Play,
  RefreshCw,
  RotateCw,
  Server,
  Square,
  Terminal,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { BackUpNowDialog } from "@/components/back-up-now-dialog";
import { CopyDatabaseDialog } from "@/components/copy-database-dialog";
import type { MenuItem } from "@/components/kit/actions-menu";
import { usePageActions } from "@/components/kit/commands";
import { ConfirmDialog } from "@/components/kit/confirm-dialog";
import { FailureBanner } from "@/components/kit/failure-banner";
import { EditionPill, ProductionPill } from "@/components/kit/instance-pills";
import { RecordPage } from "@/components/kit/record-page";
import type { RecordTab } from "@/components/kit/record-tabs";
import { StatusBanner } from "@/components/kit/status-banner";
import { StatusPill, statusWords } from "@/components/kit/status-pill";
import { LoginAsDialog } from "@/components/login-as-dialog";
import { RemoveInstanceDialog } from "@/components/remove-instance-dialog";
import { UpdateNowDialog, useUpdateNow } from "@/components/update-now";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useApiCall } from "@/hooks/use-api-call";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";
import { orThrow } from "@/lib/api/error-message";
import type { components } from "@/lib/api/schema";
import { inCluster } from "@/lib/cluster";
import type { RunFailure } from "@/lib/run-failure";
import type { FinalBackupStorage } from "@/lib/storages";
import { canBackUp, canLogInAs, canManageInstances, canOpenShell, canRemoveInstance, type Role } from "@/lib/roles";

type Instance = components["schemas"]["InstanceDetailDto"];
type Supports = components["schemas"]["InstanceSupportsDto"];

/**
 * An instance's tabs, each its own URL under `base`: Overview first, Settings
 * last. Mail exists only off production, whose mail is sent for real; Shell is
 * hidden from developers on production, as the API refuses them. A tab the
 * instance doesn't support where it runs (`supports`, decision 0017) is absent.
 */
export function instanceTabs(base: string, production: boolean, role: Role, supports: Supports): RecordTab[] {
  return [
    { label: "Overview", href: base },
    { label: "Repositories", href: `${base}/repositories` },
    // Its updates, backups and restores (T-122); an update's own page, under …/updates/, is this tab's.
    { label: "History", href: `${base}/history`, also: [`${base}/updates`] },
    supports.logs && { label: "Logs", href: `${base}/logs` },
    supports.mail && !production && { label: "Mail", href: `${base}/mail` },
    supports.shell && canOpenShell(role, production) && { label: "Shell", href: `${base}/shell` },
    supports.metrics && { label: "Metrics", href: `${base}/metrics` },
    supports.backups && { label: "Backups", href: `${base}/backups` },
    supports.domains && { label: "Domains", href: `${base}/domains` },
    { label: "Database", href: `${base}/database` },
    { label: "Settings", href: `${base}/settings` },
  ].filter((tab) => tab !== false);
}

/**
 * The instance record: its page header (Update now, Log in as…, Open Odoo and the "⋯" menu;
 * Production, edition and status; its URL, server and version; its tabs) and the open tab below them. Rendered by the record's
 * layout, so the header stays while the tabs change.
 *
 * When its last update failed (`failure`), a banner under the header says where
 * and why, with Retry for those who may Update now: it queues an Update now with
 * the failed update's module upgrade, and after a failed creation shows the new
 * database's admin login first, as Update now does.
 *
 * Log in as… opens Odoo as one of its users, for owners and admins: disabled,
 * with the API's reason, until the instance can make a login link.
 *
 * Stop… (asked first) and Start are in the menu for owners and admins. While it
 * is stopped, a banner there says so, with Start, and what the API refuses
 * on a stopped instance is disabled with the reason.
 */
export function InstanceRecord({
  teamId,
  role,
  instance,
  failure = null,
  backupStorage = null,
  children,
}: {
  teamId: string;
  role: Role;
  instance: Instance;
  /** Where and why its latest update failed, when it did. */
  failure?: RunFailure | null;
  /** Where its backups go, a final one before a removal too: its storage, else the team's default. */
  backupStorage?: FinalBackupStorage;
  children: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const restart = useApiCall();
  const start = useApiCall();
  // Shown on the tab it was raised on only, so it does not follow the user around.
  const [notice, setNoticeOn] = useState<{ text: string; on: string }>();
  const [open, setOpen] = useState<"update" | "login" | "backup" | "restart" | "stop" | "copy" | "remove" | null>(null);
  const dialog = (name: NonNullable<typeof open>) => ({
    open: open === name,
    onOpenChange: (next: boolean) => setOpen(next ? name : null),
  });

  const base = `/teams/${teamId}/instances/${instance.id}`;
  const removing = instance.status === "removing";
  const stopped = instance.status === "stopped";
  // What the API refuses on a stopped instance (409 stopped) says why it is disabled.
  const whileStopped = stopped ? { disabled: true, reason: "Start the instance first" } : {};
  const manage = canManageInstances(role);
  // What the instance can't do where it runs isn't offered at all.
  const { supports } = instance;
  const copies = supports.copies && manage && !instance.production;
  const backUp = supports.backups && canBackUp(role);
  // Offered even where `supports.loginLinks` is false (file locks that fail in the cluster): the API's reason says what to put right.
  const logIn = canLogInAs(role);
  const hydrated = useHydrated();
  const retry = useUpdateNow(teamId, instance);
  const failed = instance.latestUpdate?.status === "failed" ? instance.latestUpdate : null;

  /** After Back up now…: says what was queued, on this tab. */
  function backupQueued(backup: { filestore: boolean }) {
    const what = backup.filestore ? "A backup" : "A database-only backup";
    setNoticeOn({ text: `${what} of ${instance.name} is queued.`, on: pathname });
    router.refresh();
  }

  const restartPath = { params: { path: { teamId, instanceId: instance.id } } };
  function restarted() {
    setNoticeOn({ text: `A restart of ${instance.name} is queued.`, on: pathname });
    router.refresh();
  }
  /** Off production at once; production asks first, as its users notice. */
  function startRestart() {
    setNoticeOn(undefined);
    if (instance.production) {
      setOpen("restart");
      return;
    }
    restart.run(() => api.POST("/teams/{teamId}/instances/{instanceId}/restart", restartPath), restarted);
  }

  /** Start asks nothing: it only brings back what was running. */
  function startInstance() {
    setNoticeOn(undefined);
    start.run(
      () => api.POST("/teams/{teamId}/instances/{instanceId}/start", restartPath),
      () => {
        setNoticeOn({ text: `A start of ${instance.name} is queued.`, on: pathname });
        router.refresh();
      },
    );
  }

  const menu: MenuItem[] = [
    ...(manage
      ? [
          {
            label: "Restart",
            icon: RotateCw,
            onClick: startRestart,
            disabled: restart.pending || removing,
            ...whileStopped,
          },
          stopped
            ? { label: "Start", icon: Play, onClick: startInstance, disabled: start.pending || removing }
            : {
                label: "Stop…",
                icon: Square,
                onClick: () => {
                  setNoticeOn(undefined);
                  setOpen("stop");
                },
                disabled: removing,
              },
        ]
      : []),
    ...(copies
      ? [{ label: "Copy database from…", icon: Copy, onClick: () => setOpen("copy"), disabled: removing, ...whileStopped }]
      : []),
    ...(backUp
      ? [
          {
            label: "Back up now…",
            icon: DatabaseBackup,
            onClick: () => {
              setNoticeOn(undefined);
              setOpen("backup");
            },
            disabled: removing,
          },
        ]
      : []),
    ...(canRemoveInstance(role, instance.production)
      ? [
          {
            label: "Remove instance…",
            icon: Trash2,
            destructive: true,
            onClick: () => setOpen("remove"),
            disabled: removing,
          },
        ]
      : []),
  ];
  // The command menu's Open shell is the Shell tab, where the role may open one.
  usePageActions(
    supports.shell && canOpenShell(role, instance.production)
      ? [{ label: "Open shell", icon: Terminal, href: `${base}/shell`, ...whileStopped }]
      : [],
  );

  return (
    <RecordPage
      header={{
        breadcrumb: [{ label: "Instances", href: `/teams/${teamId}/instances` }, { label: instance.name }],
        actions: {
          secondary: [
            ...(manage
              ? [{ label: "Update now", icon: RefreshCw, onClick: () => setOpen("update"), disabled: removing, ...whileStopped }]
              : []),
            // Beside Open Odoo; on a phone, in "⋯". The API says when it can't be done yet, and why.
            ...(logIn
              ? [
                  {
                    label: "Log in as…",
                    icon: LogIn,
                    onClick: () => setOpen("login"),
                    disabled: !instance.loginLinks.available,
                    reason: instance.loginLinks.reason ?? undefined,
                    menuOnPhone: true,
                  },
                ]
              : []),
          ],
          primary: { label: "Open Odoo", icon: ArrowUpRight, href: instance.url, disabled: removing },
          menu,
        },
        pills: (
          <>
            <StatusPill status={statusWords.instance[instance.status]} />
            {instance.production && <ProductionPill />}
            <EditionPill edition={instance.edition} />
          </>
        ),
        properties: [
          {
            icon: Globe,
            label: "Address",
            value: (
              <a href={instance.url} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                {instance.url}
              </a>
            ),
          },
          {
            icon: Server,
            label: "Server",
            value: (
              <Link href={`/teams/${teamId}/servers/${instance.serverId}`} className="hover:text-foreground hover:underline">
                {instance.serverName}
              </Link>
            ),
          },
          { icon: Layers, label: "Version", value: `Odoo ${instance.odooVersion}` },
        ],
        tabs: instanceTabs(base, instance.production, role, supports),
      }}
    >
      {stopped && (
        <StatusBanner
          status={statusWords.instance.stopped}
          title={`${instance.name} is stopped`}
          description="Odoo and its scheduled actions are off until it starts; its site answers that it is unavailable."
          action={
            manage && (
              <Button type="button" variant="outline" disabled={!hydrated || start.pending} onClick={startInstance}>
                <Play aria-hidden />
                {start.pending ? "Starting…" : "Start"}
              </Button>
            )
          }
        />
      )}
      {failed && failure && !removing && (
        <FailureBanner
          title={failed.trigger === "create" ? "The creation failed" : "The last update failed"}
          step={failure.step}
          error={failure.error}
          action={
            manage && (
              <Button
                type="button"
                variant="outline"
                disabled={!hydrated || retry.pending || stopped}
                title={stopped ? "Start the instance first" : undefined}
                onClick={() => retry.start(failed.upgrade)}
              >
                {retry.pending ? "Retrying…" : "Retry"}
              </Button>
            )
          }
        />
      )}
      {(retry.error ?? restart.error ?? start.error) && (
        <Alert variant="destructive">
          <AlertDescription>{retry.error ?? restart.error ?? start.error}</AlertDescription>
        </Alert>
      )}
      {notice?.on === pathname && (
        <p role="status" className="text-muted-foreground">
          {notice.text}
        </p>
      )}
      {children}
      {manage && <UpdateNowDialog teamId={teamId} instance={instance} {...dialog("update")} />}
      {logIn && <LoginAsDialog teamId={teamId} instance={instance} {...dialog("login")} />}
      {manage && retry.dialog}
      {manage && instance.production && (
        <ConfirmDialog
          title={`Restart ${instance.name}?`}
          description={
            inCluster(instance)
              ? `${instance.name} is production: a new Odoo starts with its current settings, then the old one stops. Its site keeps answering.`
              : `${instance.name} is production: Odoo stops for a few seconds and starts again with its current settings. Requests made meanwhile fail.`
          }
          confirmLabel="Restart"
          onConfirm={async () => {
            await orThrow(api.POST("/teams/{teamId}/instances/{instanceId}/restart", restartPath));
            restarted();
          }}
          {...dialog("restart")}
        />
      )}
      {manage && (
        <ConfirmDialog
          title={`Stop ${instance.name}?`}
          description={`Odoo and its scheduled actions stop until someone starts ${instance.name} again, and its site answers that it is unavailable. Its database and files stay as they are.`}
          confirmLabel="Stop"
          onConfirm={async () => {
            await orThrow(api.POST("/teams/{teamId}/instances/{instanceId}/stop", restartPath));
            setNoticeOn({ text: `A stop of ${instance.name} is queued.`, on: pathname });
            router.refresh();
          }}
          {...dialog("stop")}
        />
      )}
      {backUp && (
        <BackUpNowDialog
          teamId={teamId}
          instance={instance}
          storage={backupStorage}
          onQueued={backupQueued}
          {...dialog("backup")}
        />
      )}
      {copies && <CopyDatabaseDialog teamId={teamId} instance={instance} {...dialog("copy")} />}
      {canRemoveInstance(role, instance.production) && (
        <RemoveInstanceDialog
          teamId={teamId}
          instance={instance}
          hasDatabase={instance.currentUpdate !== null}
          backupStorage={backupStorage}
          {...dialog("remove")}
        />
      )}
    </RecordPage>
  );
}
