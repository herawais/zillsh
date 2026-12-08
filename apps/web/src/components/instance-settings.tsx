import { ChangeStageDialog } from "@/components/change-stage-dialog";
import { DangerZone } from "@/components/kit/danger-zone";
import { FormSection } from "@/components/kit/form-section";
import { StagePill } from "@/components/kit/stage-pill";
import { RemoveBranchDialog } from "@/components/remove-branch-dialog";
import { getInstance } from "@/lib/instance";
import { canRemoveBranch, settableStages, type Role, type Stage } from "@/lib/roles";

// domain-model.md, "What a stage means".
const stageMeans: Record<Stage, string> = {
  development: "Every build drops its database and creates it fresh, with demo data. Its mail is caught.",
  staging: "Every build replaces its database with a neutralized copy of production's. Its mail is caught.",
  production:
    "Builds keep its database and update the repository's modules. Its mail is sent for real, and it is backed up daily.",
};

/**
 * An instance's Settings tab: its stage, and removing the branch in a danger
 * zone. Both open the same dialogs as the record's "⋯" menu.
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
  const { branch, stage } = await getInstance(teamId, projectId, instanceId);
  const branchProps = { teamId, projectId, branch, stage };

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
