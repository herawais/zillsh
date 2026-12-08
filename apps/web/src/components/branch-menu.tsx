"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ActionsMenu, type MenuItem } from "@/components/kit/actions-menu";
import { ConfirmDialog } from "@/components/kit/confirm-dialog";
import { stages } from "@/components/stage";
import { api } from "@/lib/api/client";
import { orThrow } from "@/lib/api/error-message";
import { canManageProjects, canRemoveBranch, settableStages, type Role, type Stage } from "@/lib/roles";

type Action = { kind: "stage"; stage: Stage } | { kind: "remove" };

/** What a branch's menu reports: a change made ("status") or a refusal ("alert"). */
export type Notice = { tone: "status" | "alert"; text: string };

/**
 * A pipeline card's "⋯": deploy the branch, change its stage, remove it, as far
 * as `role` allows; removal last, in red. Anything that makes, unmakes or
 * removes production asks to type the branch's name first; removing another
 * branch asks once. What happened goes to `onNotice`, which outlives the card:
 * a stage change moves the card to another column.
 */
export function BranchMenu({
  teamId,
  projectId,
  branch,
  stage,
  role,
  production,
  onNotice,
}: {
  teamId: string;
  projectId: string;
  branch: string;
  stage: Stage;
  role: Role;
  /** The project's production branch, if it has one. */
  production: string | null;
  onNotice(notice: Notice): void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<Action | null>(null);

  const path = { teamId, projectId, branch };
  const careful = (action: Action) =>
    stage === "production" || (action.kind === "stage" && action.stage === "production");

  /** Runs `work`, reporting a refusal instead of throwing. */
  async function attempt(work: () => Promise<void>) {
    setBusy(true);
    try {
      await work();
    } catch (thrown) {
      onNotice({ tone: "alert", text: thrown instanceof Error ? thrown.message : String(thrown) });
    } finally {
      setBusy(false);
    }
  }

  async function deploy() {
    const build = await orThrow(
      api.POST("/teams/{teamId}/projects/{projectId}/branches/{branch}/builds", { params: { path } }),
    );
    router.push(`/teams/${teamId}/projects/${projectId}/builds/${build.id}`);
  }

  /** Throws the API's refusal, for the confirm dialog to show. */
  async function apply(action: Action) {
    if (action.kind === "stage") {
      await orThrow(
        api.PATCH("/teams/{teamId}/projects/{projectId}/branches/{branch}", {
          params: { path },
          body: { stage: action.stage },
        }),
      );
      onNotice({ tone: "status", text: `${branch} is now ${action.stage}. It applies from its next build.` });
    } else {
      await orThrow(api.DELETE("/teams/{teamId}/projects/{projectId}/branches/{branch}", { params: { path } }));
      onNotice({ tone: "status", text: `${branch} is being removed.` });
    }
    router.refresh();
  }

  function choose(action: Action) {
    if (action.kind === "stage" && !careful(action)) void attempt(() => apply(action));
    else setConfirming(action);
  }

  const items: MenuItem[] = [];
  if (canManageProjects(role)) items.push({ label: "Deploy", disabled: busy, onClick: () => void attempt(deploy) });
  for (const target of stages.filter((target) => settableStages(role, stage).includes(target))) {
    const taken = target === "production" && production !== null && production !== branch;
    items.push({
      label: taken ? `Make production (${production} already is)` : `Make ${target}`,
      disabled: taken || busy,
      onClick: () => choose({ kind: "stage", stage: target }),
    });
  }
  if (canRemoveBranch(role, stage))
    items.push({ label: "Remove branch…", destructive: true, disabled: busy, onClick: () => choose({ kind: "remove" }) });

  return (
    <>
      <ActionsMenu label={`Actions for ${branch}`} items={items} appearance="ghost" />
      {confirming && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setConfirming(null)}
          title={confirming.kind === "remove" ? `Remove ${branch}?` : `Make ${branch} ${confirming.stage}?`}
          description={consequences(stage, confirming)}
          confirmLabel={confirming.kind === "remove" ? "Remove branch" : `Make ${confirming.stage}`}
          destructive={confirming.kind === "remove" || stage === "production"}
          typeToConfirm={careful(confirming) ? branch : undefined}
          onConfirm={() => apply(confirming)}
        />
      )}
    </>
  );
}

/** What the change does, in a sentence or two, for the confirmation. */
function consequences(stage: Stage, action: Action) {
  if (action.kind === "remove")
    return stage === "production"
      ? "This removes the production instance from its server, with its database and files. It cannot be undone."
      : "This removes the branch's instance from its server, with its database and files.";
  if (action.stage === "production")
    return "From its next build, its database is kept and updated, never replaced, its mail is sent for real, and staging branches copy it.";
  return "From its next build, its database is no longer kept: the build replaces it, and production's data in this instance is lost. Its mail is caught.";
}
