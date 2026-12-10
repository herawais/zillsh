import { cookies } from "next/headers";
import { InstanceGeneral } from "@/components/instance-general";
import { DangerZone } from "@/components/kit/danger-zone";
import { RemoveInstanceDialog } from "@/components/remove-instance-dialog";
import { SettingsFile, type SettingsKind } from "@/components/settings-file";
import { serverApi } from "@/lib/api/client";
import { getTeam } from "@/lib/current-user";
import { getInstance } from "@/lib/instance";
import { canChangeSettings, canManageInstances, canRemoveInstance, canSwitchProduction } from "@/lib/roles";

/**
 * An instance's Settings tab, in sections: General (its name, server and
 * version; its domain; Production), Odoo configuration (odoo.conf), Python
 * requirements (requirements.txt, beside the repositories' own), then the
 * danger zone. Each section is a form of its own.
 */
export async function InstanceSettings({ teamId, instanceId }: { teamId: string; instanceId: string }) {
  const [team, instance] = await Promise.all([getTeam(teamId), getInstance(teamId, instanceId)]);
  const client = serverApi((await cookies()).toString());
  const read = async (kind: SettingsKind) => {
    const { data, response } = await client.GET("/teams/{teamId}/instances/{instanceId}/settings/{kind}", {
      params: { path: { teamId, instanceId, kind } },
    });
    if (!data) throw new Error(`GET settings/${kind} answered ${response.status}`);
    return data;
  };
  const [odooConf, requirements] = await Promise.all([read("odoo-conf"), read("requirements")]);
  const file = {
    teamId,
    instance: { id: instance.id, name: instance.name, serverId: instance.serverId, production: instance.production },
    canEdit: canChangeSettings(team.role),
    hasDatabase: instance.currentUpdate !== null,
  };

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
      <SettingsFile
        {...file}
        kind="odoo-conf"
        title="Odoo configuration"
        description="The instance's odoo.conf. Zillsh's lines come first and stay locked; the instance's own follow. Applying a change restarts Odoo."
        initial={odooConf}
      />
      <SettingsFile
        {...file}
        kind="requirements"
        title="Python requirements"
        description="Python packages the instance installs besides Odoo's and its repositories' own, as a requirements.txt. Applying a change installs them and restarts Odoo."
        initial={requirements}
      />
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
