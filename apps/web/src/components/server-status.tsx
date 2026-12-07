import { CircleAlert, CircleCheck, CircleDashed, CircleX, LoaderCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { components } from "@/lib/api/schema";

type Status = components["schemas"]["ServerDto"]["status"];

// In words and with an icon, not by color alone.
const statuses = {
  new: { label: "New", icon: CircleDashed, variant: "outline" },
  bootstrapping: { label: "Bootstrapping", icon: LoaderCircle, variant: "secondary" },
  ready: { label: "Ready", icon: CircleCheck, variant: "default" },
  unreachable: { label: "Unreachable", icon: CircleAlert, variant: "destructive" },
  failed: { label: "Failed", icon: CircleX, variant: "destructive" },
} as const satisfies Record<Status, object>;

export function ServerStatus({ status }: { status: Status }) {
  const { label, icon: Icon, variant } = statuses[status];
  return (
    <Badge variant={variant}>
      <Icon className={status === "bootstrapping" ? "animate-spin" : undefined} />
      {label}
    </Badge>
  );
}
