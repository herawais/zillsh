"use client";

import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { ChangeStageDialog } from "@/components/change-stage-dialog";
import type { MenuItem } from "@/components/kit/actions-menu";
import { RecordPage } from "@/components/kit/record-page";
import type { RecordTab } from "@/components/kit/record-tabs";
import { StagePill } from "@/components/kit/stage-pill";
import { StatusPill, statusWords } from "@/components/kit/status-pill";
import { RemoveBranchDialog } from "@/components/remove-branch-dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useApiCall } from "@/hooks/use-api-call";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";
import {
  canBackUp,
  canManageProjects,
  canOpenShell,
  canRemoveBranch,
  settableStages,
  type Role,
  type Stage,
} from "@/lib/roles";

type Instance = components["schemas"]["InstanceDetailDto"];

/**
 * An instance's tabs, each its own URL under `base`: Overview first, Settings
 * last. Mail is hidden on production, whose mail is real and never caught
 * (T-033); Shell is hidden from developers there, as the API refuses them (T-035).
 */
export function instanceTabs(base: string, stage: Stage, role: Role): RecordTab[] {
  return [
    { label: "Overview", href: base },
    { label: "Builds", href: `${base}/builds` },
    { label: "Logs", href: `${base}/logs` },
    stage !== "production" && { label: "Mail", href: `${base}/mail` },
    canOpenShell(role, stage) && { label: "Shell", href: `${base}/shell` },
    { label: "Metrics", href: `${base}/metrics` },
    { label: "Backups", href: `${base}/backups` },
    { label: "Settings", href: `${base}/settings` },
  ].filter((tab) => tab !== false);
}

/**
 * The instance record: its header with Deploy, Open Odoo and the "⋯" menu, its
 * tabs, and the open tab below them. Rendered by the record's layout, so the
 * header and tabs stay while the tabs change.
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
  const deploy = useApiCall();
  const backUp = useApiCall();
  // Shown on the tab it was raised on only, so it does not follow the user around.
  const [notice, setNoticeOn] = useState<{ text: string; on: string }>();
  const setNotice = (text?: string) => setNoticeOn(text === undefined ? undefined : { text, on: pathname });
  const [changingStage, setChangingStage] = useState(false);
  const [removing, setRemoving] = useState(false);

  const { projectId, branch, stage } = instance;
  const projectPath = `/teams/${teamId}/projects/${projectId}`;
  const path = { teamId, projectId, branch };

  function startDeploy() {
    setNotice(undefined);
    deploy.run(
      () => api.POST("/teams/{teamId}/projects/{projectId}/branches/{branch}/builds", { params: { path } }),
      (build) => router.push(`${projectPath}/builds/${build.id}`),
    );
  }

  function startBackup() {
    setNotice(undefined);
    backUp.run(
      () => api.POST("/teams/{teamId}/projects/{projectId}/branches/{branch}/backups", { params: { path } }),
      () => {
        setNotice(`A backup of ${branch} is queued.`);
        router.refresh();
      },
    );
  }

  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(instance.url);
      setNotice(`Copied ${instance.url}`);
    } catch {
      // No clipboard outside HTTPS or localhost: show it to copy by hand.
      setNotice(`This browser does not allow copying here. The URL is ${instance.url}`);
    }
  }

  const menu: MenuItem[] = [
    ...(canBackUp(role) ? [{ label: "Back up now", onClick: startBackup, disabled: backUp.pending }] : []),
    ...(settableStages(role, stage).length > 0
      ? [{ label: "Change stage…", onClick: () => setChangingStage(true) }]
      : []),
    { label: "Copy instance URL", onClick: copyUrl },
    ...(canRemoveBranch(role, stage)
      ? [{ label: "Remove branch…", destructive: true, onClick: () => setRemoving(true) }]
      : []),
  ];
  const error = deploy.error ?? backUp.error;

  return (
    <RecordPage
      header={{
        breadcrumb: [
          { label: "Projects", href: `/teams/${teamId}/projects` },
          { label: instance.projectName, href: projectPath },
          { label: branch },
        ],
        title: branch,
        pills: (
          <>
            <StagePill stage={stage} />
            <StatusPill status={statusWords.instance[instance.status]} />
          </>
        ),
        meta: (
          <a href={instance.url} target="_blank" rel="noreferrer" className="text-primary hover:underline">
            {instance.url}
          </a>
        ),
        actions: {
          secondary: canManageProjects(role)
            ? [{ label: deploy.pending ? "Deploying…" : "Deploy", onClick: startDeploy, disabled: deploy.pending }]
            : [],
          primary: { label: "Open Odoo", href: instance.url, disabled: instance.status === "removing" },
          menu,
        },
      }}
      tabs={instanceTabs(`${projectPath}/instances/${instance.id}`, stage, role)}
    >
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {notice?.on === pathname && (
        <p role="status" className="text-sm text-muted-foreground">
          {notice.text}
        </p>
      )}
      {children}
      {settableStages(role, stage).length > 0 && (
        <ChangeStageDialog
          teamId={teamId}
          projectId={projectId}
          branch={branch}
          stage={stage}
          role={role}
          open={changingStage}
          onOpenChange={setChangingStage}
          onChanged={setNotice}
        />
      )}
      {canRemoveBranch(role, stage) && (
        <RemoveBranchDialog
          teamId={teamId}
          projectId={projectId}
          branch={branch}
          stage={stage}
          open={removing}
          onOpenChange={setRemoving}
        />
      )}
    </RecordPage>
  );
}
