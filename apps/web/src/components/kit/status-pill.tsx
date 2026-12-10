import { Clock, LoaderCircle } from "lucide-react";
import type { components } from "@/lib/api/schema";
import { cn } from "@/lib/utils";

type Schemas = components["schemas"];
type Tone = "good" | "warning" | "critical" | "neutral";

const tones: Record<Tone, { pill: string; dot: string }> = {
  good: { pill: "bg-status-good-surface text-status-good-text", dot: "bg-status-good" },
  warning: { pill: "bg-status-warning-surface text-status-warning-text", dot: "bg-status-warning" },
  critical: { pill: "bg-status-critical-surface text-status-critical-text", dot: "bg-status-critical" },
  neutral: { pill: "bg-status-neutral-surface text-status-neutral-text", dot: "bg-status-neutral" },
};

// The color follows the word; anything not listed is grey.
const toneOf: Record<string, Tone> = {
  running: "good",
  succeeded: "good",
  ready: "good",
  applied: "good",
  creating: "warning",
  updating: "warning",
  bootstrapping: "warning",
  queued: "warning",
  removing: "warning",
  restoring: "warning",
  "backing up": "warning",
  "in progress": "warning",
  applying: "warning",
  failed: "critical",
  unreachable: "critical",
  // What needs attention, on the team's Overview.
  "update failed": "critical",
  "instance failed": "critical",
  "backup overdue": "warning",
  "bootstrap failed": "critical",
  "disk over 90 %": "warning",
  "memory over 90 %": "warning",
};
const busy = new Set(["creating", "updating", "bootstrapping", "removing", "restoring", "backing up", "in progress", "applying"]);

/**
 * A status in words, with a dot or spinner and a color as a supplement, never
 * color alone. Pass the word to show, for example `statusWords.server[s.status]`.
 */
export function StatusPill({ status }: { status: string }) {
  const word = status.toLowerCase();
  const tone = tones[toneOf[word] ?? "neutral"];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs leading-4 font-semibold whitespace-nowrap",
        tone.pill,
      )}
    >
      {busy.has(word) ? (
        <LoaderCircle aria-hidden className="size-3 animate-spin" />
      ) : word === "queued" ? (
        <Clock aria-hidden className="size-3" />
      ) : (
        <span aria-hidden className={cn("size-1.5 rounded-full", tone.dot)} />
      )}
      {status}
    </span>
  );
}

/**
 * The words for the API's statuses. An instance being created or updated says so;
 * a running update is "Updating", a running backup "Backing up".
 */
export const statusWords = {
  server: {
    new: "New",
    bootstrapping: "Bootstrapping",
    ready: "Ready",
    unreachable: "Unreachable",
    failed: "Failed",
  } satisfies Record<Schemas["ServerDto"]["status"], string>,
  instance: {
    creating: "Creating",
    updating: "Updating",
    running: "Running",
    failed: "Failed",
    removing: "Removing",
  } satisfies Record<Schemas["InstanceDto"]["status"], string>,
  update: {
    queued: "Queued",
    running: "Updating",
    success: "Succeeded",
    failed: "Failed",
  } satisfies Record<Schemas["UpdateDto"]["status"], string>,
  backup: {
    queued: "Queued",
    running: "Backing up",
    success: "Succeeded",
    failed: "Failed",
  } satisfies Record<Schemas["BackupDto"]["status"], string>,
  /** A version of an instance's odoo.conf or requirements.txt: applying while its run applies it. */
  settings: {
    pending: "Applying",
    applied: "Applied",
    failed: "Failed",
  } satisfies Record<Schemas["SettingsVersionDto"]["status"], string>,
  /** A playbook run on a server, whichever playbook it is. */
  run: {
    queued: "Queued",
    running: "In progress",
    success: "Succeeded",
    failed: "Failed",
  } satisfies Record<Schemas["RunSummaryDto"]["status"], string>,
};
