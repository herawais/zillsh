import { InstanceLog } from "@/components/instance-log";
import { InstanceMail } from "@/components/instance-mail";
import { InstanceShell } from "@/components/instance-shell";
import { InstanceMetrics } from "@/components/metrics";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { components } from "@/lib/api/schema";
import { canOpenShell, type Role } from "@/lib/roles";

type Stage = components["schemas"]["BranchDto"]["stage"];

/**
 * An instance's log, mail, shell, metrics and backups, one tab each, offered by
 * stage and role. Only the open tab is mounted: the log and the metrics are asked
 * for while their tab is open, and closing the Shell tab ends the session. The
 * backups come rendered by the page, which knows the instance's branch.
 */
export function InstanceTabs({
  teamId,
  instanceId,
  stage,
  role,
  backups,
}: {
  teamId: string;
  instanceId: string;
  stage: Stage;
  role: Role;
  backups: React.ReactNode;
}) {
  const props = { teamId, instanceId };
  const tabs = [
    { value: "log", label: "Log", content: <InstanceLog {...props} /> },
    // Production sends real mail; nothing is caught (T-033).
    stage !== "production" && { value: "mail", label: "Mail", content: <InstanceMail {...props} /> },
    canOpenShell(role, stage) && { value: "shell", label: "Shell", content: <InstanceShell {...props} /> },
    { value: "metrics", label: "Metrics", content: <InstanceMetrics {...props} /> },
    { value: "backups", label: "Backups", content: backups },
  ].filter((tab) => tab !== false);

  return (
    <Tabs defaultValue="log">
      <TabsList aria-label="Instance">
        {tabs.map((tab) => (
          <TabsTrigger key={tab.value} value={tab.value} className="px-3">
            {tab.label}
          </TabsTrigger>
        ))}
      </TabsList>
      {tabs.map((tab) => (
        <TabsContent key={tab.value} value={tab.value} className="pt-2">
          {tab.content}
        </TabsContent>
      ))}
    </Tabs>
  );
}
