"use client";

import { ArrowUpRight, Copy, DatabaseBackup, Globe, Layers, RefreshCw, RotateCw, Server, Terminal, Trash2 } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { CopyDatabaseDialog } from "@/components/copy-database-dialog";
import type { MenuItem } from "@/components/kit/actions-menu";
import { usePageActions } from "@/components/kit/commands";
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
 * The instance record: the page bar (Update now, Open Odoo and the "⋯" menu),
 * its record header (Production, edition and status; its URL, server and
 * version), its tabs, and the open tab below them. Rendered by the record's
 * layout, so the bar, header and tabs stay while the tabs change.
 */
export function InstanceRecord({
  teamId,
  role,
  instance,
  children,
}: {
  teamId: string;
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
    ...(manage ? [{ label: "Restart", icon: RotateCw, onClick: startRestart, disabled: restart.pending || removing }] : []),
    ...(manage && !instance.production
      ? [{ label: "Copy database from…", icon: Copy, onClick: () => setOpen("copy"), disabled: removing }]
      : []),
    ...(canBackUp(role)
      ? [{ label: "Back up now", icon: DatabaseBackup, onClick: startBackup, disabled: backUp.pending || removing }]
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
    canOpenShell(role, instance.production) ? [{ label: "Open shell", icon: Terminal, href: `${base}/shell` }] : [],
  );

  return (
    <RecordPage
      bar={{
        breadcrumb: [{ label: "Instances", href: `/teams/${teamId}/instances` }, { label: instance.name }],
        actions: {
          secondary: manage
            ? [{ label: "Update now", icon: RefreshCw, onClick: () => setOpen("update"), disabled: removing }]
            : [],
          primary: { label: "Open Odoo", icon: ArrowUpRight, href: instance.url, disabled: removing },
          menu,
        },
      }}
      header={{
        title: instance.name,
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
      }}
      tabs={instanceTabs(base, instance.production, role)}
    >
      {(backUp.error ?? restart.error) && (
        <Alert variant="destructive" className="mt-4">
          <AlertDescription>{backUp.error ?? restart.error}</AlertDescription>
        </Alert>
      )}
      {notice?.on === pathname && (
        <p role="status" className="pt-4 text-muted-foreground">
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
