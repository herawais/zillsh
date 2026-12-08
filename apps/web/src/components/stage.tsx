import { Code, FlaskConical, ShieldCheck, type LucideIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { Stage } from "@/lib/roles";

// Production first, then staging, then development.
export const stages: Stage[] = ["production", "staging", "development"];

const looks: Record<Stage, { label: string; icon: LucideIcon; variant: "default" | "secondary" | "outline" }> = {
  production: { label: "Production", icon: ShieldCheck, variant: "default" },
  staging: { label: "Staging", icon: FlaskConical, variant: "secondary" },
  development: { label: "Development", icon: Code, variant: "outline" },
};

export function stageLabel(stage: Stage) {
  return looks[stage].label;
}

/** Branches grouped by stage, production first; the API's order within a stage. */
export function byStage<T extends { stage: Stage }>(branches: T[]): T[] {
  return stages.flatMap((stage) => branches.filter((branch) => branch.stage === stage));
}

/** A branch's stage, in words and with an icon, never by color alone. */
export function StageBadge({ stage }: { stage: Stage }) {
  const { label, icon: Icon, variant } = looks[stage];
  return (
    <Badge variant={variant}>
      <Icon />
      {label}
    </Badge>
  );
}
