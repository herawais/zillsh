import {
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleX,
  Clock,
  LoaderCircle,
  type LucideIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { components } from "@/lib/api/schema";

type Schemas = components["schemas"];
type Look = { label: string; icon: LucideIcon; variant: "default" | "secondary" | "outline" | "destructive" };

// Statuses are shown in words and with an icon, never by color alone.
function StatusBadge({ look, busy }: { look: Look; busy?: boolean }) {
  const Icon = look.icon;
  return (
    <Badge variant={look.variant}>
      <Icon className={busy ? "animate-spin" : undefined} />
      {look.label}
    </Badge>
  );
}

const servers: Record<Schemas["ServerDto"]["status"], Look> = {
  new: { label: "New", icon: CircleDashed, variant: "outline" },
  bootstrapping: { label: "Bootstrapping", icon: LoaderCircle, variant: "secondary" },
  ready: { label: "Ready", icon: CircleCheck, variant: "default" },
  unreachable: { label: "Unreachable", icon: CircleAlert, variant: "destructive" },
  failed: { label: "Failed", icon: CircleX, variant: "destructive" },
};

export function ServerStatus({ status }: { status: Schemas["ServerDto"]["status"] }) {
  return <StatusBadge look={servers[status]} busy={status === "bootstrapping"} />;
}

const instances: Record<Schemas["InstanceDto"]["status"], Look> = {
  deploying: { label: "Deploying", icon: LoaderCircle, variant: "secondary" },
  running: { label: "Running", icon: CircleCheck, variant: "default" },
  failed: { label: "Failed", icon: CircleX, variant: "destructive" },
  removing: { label: "Removing", icon: LoaderCircle, variant: "secondary" },
};

export function InstanceStatus({ status }: { status: Schemas["InstanceDto"]["status"] }) {
  return <StatusBadge look={instances[status]} busy={status === "deploying" || status === "removing"} />;
}

const runs: Record<Schemas["BuildDto"]["status"], Look> = {
  queued: { label: "Queued", icon: Clock, variant: "outline" },
  running: { label: "Running", icon: LoaderCircle, variant: "secondary" },
  success: { label: "Succeeded", icon: CircleCheck, variant: "default" },
  failed: { label: "Failed", icon: CircleX, variant: "destructive" },
};

/** A build's or other run's status. */
export function RunStatus({ status }: { status: Schemas["BuildDto"]["status"] }) {
  return <StatusBadge look={runs[status]} busy={status === "running"} />;
}
