import { cookies } from "next/headers";
import { ChangeStageDialog } from "@/components/change-stage-dialog";
import { InstanceConfiguration } from "@/components/instance-configuration";
import { DangerZone } from "@/components/kit/danger-zone";
import { FormSection } from "@/components/kit/form-section";
import { StagePill } from "@/components/kit/stage-pill";
import { RemoveBranchDialog } from "@/components/remove-branch-dialog";
import { serverApi } from "@/lib/api/client";
import { getInstance } from "@/lib/instance";
import { canEditInstanceSettings, canRemoveBranch, settableStages, type Role, type Stage } from "@/lib/roles";

// domain-model.md, "What a stage means".
const stageMeans: Record<Stage, string> = {
  development: "Every build drops its database and creates it fresh, with demo data. Its mail is caught.",
  staging: "Every build replaces its database with a neutralized copy of production's. Its mail is caught.",
  production:
    "Builds keep its database and update the repository's modules. Its mail is sent for real, and it is backed up daily.",
};

/**
 * An instance's Settings tab: its stage, its Odoo configuration and Python
 * packages, and removing the branch in a danger zone. The stage and the removal
 * open the same dialogs as the record's "⋯" menu.
 */
export async function InstanceSettings({
  teamId,
  projectId,
  instanceId,
  role,
}: {
  teamId: string;
  projectId: string;
  instanceId: string;
  role: Role;
}) {
  const client = serverApi((await cookies()).toString());
  const [instance, { data: settings, response }] = await Promise.all([
    getInstance(teamId, projectId, instanceId),
    client.GET("/teams/{teamId}/instances/{instanceId}/settings", { params: { path: { teamId, instanceId } } }),
  ]);
  const { branch, stage, serverId, memoryLimit, odooVersion } = instance;
  const branchProps = { teamId, projectId, branch, stage };
  if (!settings) throw new Error(`GET instance settings answered ${response.status}`);

  return (
    <div className="flex max-w-[720px] flex-col gap-5">
      <FormSection
        title="Stage"
        description="Decides how a build sets up the database and whether mail is real. A change applies from the next build."
      >
        <div className="flex flex-wrap items-center gap-3">
          <StagePill stage={stage} />
          <p className="text-[13px] text-muted-foreground">{stageMeans[stage]}</p>
        </div>
        {settableStages(role, stage).length > 0 && (
          <ChangeStageDialog {...branchProps} role={role} trigger="Change stage…" />
        )}
      </FormSection>
      <InstanceConfiguration
        teamId={teamId}
        instance={{ id: instanceId, serverId, branch, stage, memoryLimit, odooVersion }}
        canEdit={canEditInstanceSettings(role, stage)}
        readOnlyReason={
          role === "developer"
            ? "Only owners and admins can change these settings."
            : "Only owners can change the settings of a production instance."
        }
        initial={settings}
      />
      {canRemoveBranch(role, stage) && (
        <DangerZone
          items={[
            {
              title: "Remove branch",
              description: `Removes ${branch}'s instance from its server, with its database and files. The branch in git is untouched.`,
              action: <RemoveBranchDialog {...branchProps} trigger="Remove branch…" />,
            },
          ]}
        />
      )}
    </div>
  );
}
