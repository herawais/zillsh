"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { CopyDatabaseDialog } from "@/components/copy-database-dialog";
import type { MenuItem } from "@/components/kit/actions-menu";
import { ConfirmDialog } from "@/components/kit/confirm-dialog";
import { EditionPill, ProductionPill } from "@/components/kit/instance-pills";
import { RecordPage } from "@/components/kit/record-page";
import type { RecordTab } from "@/components/kit/record-tabs";
import { StatusPill, statusWords } from "@/components/kit/status-pill";
import { RemoveInstanceDialog } from "@/components/remove-instance-dialog";
import { UpdateNowDialog } from "@/components/update-now";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useApiCall } from "@/hooks/use-api-call";
import { api } from "@/lib/api/client";
import { orThrow } from "@/lib/api/error-message";
import type { components } from "@/lib/api/schema";
import { canBackUp, canManageInstances, canOpenShell, canRemoveInstance, type Role } from "@/lib/roles";

type Instance = components["schemas"]["InstanceDetailDto"];

/**
 * An instance's tabs, each its own URL under `base`: Overview first, Settings
 * last. Mail exists only off production, whose mail is sent for real; Shell is
 * hidden from developers on production, as the API refuses them.
 */
export function instanceTabs(base: string, production: boolean, role: Role): RecordTab[] {
  return [
    { label: "Overview", href: base },
    { label: "Repositories", href: `${base}/repositories` },
    { label: "Updates", href: `${base}/updates` },
    { label: "Logs", href: `${base}/logs` },
    !production && { label: "Mail", href: `${base}/mail` },
    canOpenShell(role, production) && { label: "Shell", href: `${base}/shell` },
    { label: "Metrics", href: `${base}/metrics` },
    { label: "Backups", href: `${base}/backups` },
    { label: "Settings", href: `${base}/settings` },
  ].filter((tab) => tab !== false);
}

/**
 * The instance record: its header (Production, edition and status; its URL,
 * server and version; Update now, Open Odoo and the "⋯" menu), its tabs, and
 * the open tab below them. Rendered by the record's layout, so the header and
 * tabs stay while the tabs change.
 */
export function InstanceRecord({
  teamId,
  teamName,
  role,
  instance,
  children,
}: {
  teamId: string;
  teamName: string;
  role: Role;
  instance: Instance;
  children: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const backUp = useApiCall();
  const restart = useApiCall();
  // Shown on the tab it was raised on only, so it does not follow the user around.
  const [notice, setNoticeOn] = useState<{ text: string; on: string }>();
  const [open, setOpen] = useState<"update" | "restart" | "copy" | "remove" | null>(null);
  const dialog = (name: NonNullable<typeof open>) => ({
    open: open === name,
    onOpenChange: (next: boolean) => setOpen(next ? name : null),
  });

  const base = `/teams/${teamId}/instances/${instance.id}`;
  const removing = instance.status === "removing";
  const manage = canManageInstances(role);

  function startBackup() {
    setNoticeOn(undefined);
    backUp.run(
      () =>
        api.POST("/teams/{teamId}/instances/{instanceId}/backups", {
          params: { path: { teamId, instanceId: instance.id } },
        }),
      () => {
        setNoticeOn({ text: `A backup of ${instance.name} is queued.`, on: pathname });
        router.refresh();
      },
    );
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

  const menu: MenuItem[] = [
    ...(manage ? [{ label: "Restart", onClick: startRestart, disabled: restart.pending || removing }] : []),
    ...(manage && !instance.production
      ? [{ label: "Copy database from…", onClick: () => setOpen("copy"), disabled: removing }]
      : []),
    ...(canBackUp(role)
      ? [{ label: "Back up now", onClick: startBackup, disabled: backUp.pending || removing }]
      : []),
    ...(canRemoveInstance(role, instance.production)
      ? [{ label: "Remove instance…", destructive: true, onClick: () => setOpen("remove"), disabled: removing }]
      : []),
  ];

  return (
    <RecordPage
      header={{
        breadcrumb: [
          { label: teamName, href: `/teams/${teamId}` },
          { label: "Instances", href: `/teams/${teamId}/instances` },
          { label: instance.name },
        ],
        title: instance.name,
        pills: (
          <>
            {instance.production && <ProductionPill />}
            <EditionPill edition={instance.edition} />
            <StatusPill status={statusWords.instance[instance.status]} />
          </>
        ),
        meta: (
          <>
            <a href={instance.url} target="_blank" rel="noreferrer" className="text-primary hover:underline">
              {instance.url}
            </a>
            <Link href={`/teams/${teamId}/servers/${instance.serverId}`} className="hover:text-foreground">
              {instance.serverName}
            </Link>
            <span>Odoo {instance.odooVersion}</span>
          </>
        ),
        actions: {
          secondary: manage ? [{ label: "Update now", onClick: () => setOpen("update"), disabled: removing }] : [],
          primary: { label: "Open Odoo", href: instance.url, disabled: removing },
          menu,
        },
      }}
      tabs={instanceTabs(base, instance.production, role)}
    >
      {(backUp.error ?? restart.error) && (
        <Alert variant="destructive">
          <AlertDescription>{backUp.error ?? restart.error}</AlertDescription>
        </Alert>
      )}
      {notice?.on === pathname && (
        <p role="status" className="text-sm text-muted-foreground">
          {notice.text}
        </p>
      )}
      {children}
      {manage && <UpdateNowDialog teamId={teamId} instance={instance} {...dialog("update")} />}
      {manage && instance.production && (
        <ConfirmDialog
          title={`Restart ${instance.name}?`}
          description={`${instance.name} is production: Odoo stops for a few seconds and starts again with its current settings. Requests made meanwhile fail.`}
          confirmLabel="Restart"
          onConfirm={async () => {
            await orThrow(api.POST("/teams/{teamId}/instances/{instanceId}/restart", restartPath));
            restarted();
          }}
          {...dialog("restart")}
        />
      )}
      {manage && !instance.production && <CopyDatabaseDialog teamId={teamId} instance={instance} {...dialog("copy")} />}
      {canRemoveInstance(role, instance.production) && (
        <RemoveInstanceDialog teamId={teamId} instance={instance} {...dialog("remove")} />
      )}
    </RecordPage>
  );
}
