import { InstanceGeneral } from "@/components/instance-general";
import { DangerZone } from "@/components/kit/danger-zone";
import { RemoveInstanceDialog } from "@/components/remove-instance-dialog";
import { getTeam } from "@/lib/current-user";
import { getInstance } from "@/lib/instance";
import { canManageInstances, canRemoveInstance, canSwitchProduction } from "@/lib/roles";

/**
 * An instance's Settings tab, in sections: General (its name, server and
 * version; its domain; Production), then the danger zone. T-070 adds the Odoo
 * configuration and Python requirements editors between the two.
 */
export async function InstanceSettings({ teamId, instanceId }: { teamId: string; instanceId: string }) {
  const [team, instance] = await Promise.all([getTeam(teamId), getInstance(teamId, instanceId)]);

  return (
    <div className="flex flex-col gap-5">
      <InstanceGeneral
        teamId={teamId}
        instance={instance}
        baseDomain={team.baseDomain}
        letsEncrypt={team.tls === "letsencrypt"}
        canEdit={canManageInstances(team.role)}
        canSwitchProduction={canSwitchProduction(team.role)}
      />
      {/* T-070: the Odoo configuration and Python requirements sections go here. */}
      {canRemoveInstance(team.role, instance.production) && (
        <DangerZone
          items={[
            {
              title: "Remove instance",
              description:
                "Deletes its database, files and site from its server, with its repositories and updates. Its backups stay in the team's storage.",
              action: (
                <RemoveInstanceDialog
                  teamId={teamId}
                  instance={{ id: instance.id, name: instance.name, production: instance.production }}
                  trigger="Remove instance…"
                />
              ),
            },
          ]}
        />
      )}
    </div>
  );
}
