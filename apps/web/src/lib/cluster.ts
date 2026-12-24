import type { components } from "@/lib/api/schema";

// Odoo in the cluster Zillsh runs in (decision 0017), a preview: how the dashboard words it.

/** Where a cluster is, in place of an address: it has none. */
export const CLUSTER_PLACE = "The cluster Zillsh runs in";

/** Why its instances' CPU and memory can't be read (`metricsAvailable` false). */
export const NO_METRICS = "the cluster's metrics-server isn't installed or doesn't answer";

/** Whether file locks work between pods on its storage, by its last check, and what that does to its instances' login links. */
export function fileLocksText(locks: components["schemas"]["FactsDto"]["fileLocks"]): string {
  switch (locks) {
    case "ok":
      return "Work between pods";
    case "slow":
      return 'Work between pods, but slowly: "Log in as…" can take longer';
    case "failed":
      return `Don't work on its storage, so "Log in as…" is off for its instances. Once they do, check again.`;
    default:
      return 'Not known, so "Log in as…" is off for its instances. Check again to try them.';
  }
}

/**
 * Whether an instance runs in the cluster: only there it has a volume. For its
 * words alone; what it can do is the API's to say, in `supports`.
 */
export function inCluster(instance: Pick<components["schemas"]["InstanceDetailDto"], "volumeGb">): boolean {
  return instance.volumeGb !== null;
}

/**
 * Whether a domain's missing certificate may still come by itself: cert-manager's
 * words while it waits, as the API passes them on. Anything else is a refusal.
 */
export function certificateWaiting(error: string | null): boolean {
  return /^(Waiting for |cert-manager doesn't have it yet)/.test(error ?? "");
}
