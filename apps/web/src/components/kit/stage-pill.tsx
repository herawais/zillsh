import type { Stage } from "@/lib/roles";
import { cn } from "@/lib/utils";

const looks: Record<Stage, { label: string; className: string }> = {
  production: { label: "Production", className: "bg-stage-production-surface text-stage-production-text" },
  staging: { label: "Staging", className: "bg-stage-staging-surface text-stage-staging-text" },
  development: { label: "Development", className: "bg-status-neutral-surface text-status-neutral-text" },
};

/** A branch's stage, in words. Square-cornered, so it never reads as a status. */
export function StagePill({ stage }: { stage: Stage }) {
  const { label, className } = looks[stage];
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md px-2 py-0.5 text-xs leading-4 font-semibold whitespace-nowrap",
        className,
      )}
    >
      {label}
    </span>
  );
}
