import type { components } from "@/lib/api/schema";
import { cn } from "@/lib/utils";

type Schemas = components["schemas"];
export type Tone = "good" | "warning" | "critical" | "neutral";

/** A tone's glyph color and its word's color: today's dot and pill text, without the tinted pill. */
const tones: Record<Tone, { glyph: string; word: string }> = {
  good: { glyph: "text-status-good", word: "text-status-good-text" },
  warning: { glyph: "text-status-warning", word: "text-status-warning-text" },
  critical: { glyph: "text-status-critical", word: "text-status-critical-text" },
  neutral: { glyph: "text-status-neutral", word: "text-status-neutral-text" },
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

/** The glyph's shape: each kind of status has its own, so a status never depends on color. */
export type Shape = "filled" | "busy" | "queued" | "failed" | "unreachable" | "attention" | "hollow";

const busy = new Set(["creating", "updating", "bootstrapping", "removing", "restoring", "backing up", "in progress", "applying"]);
const attention = new Set(["backup overdue", "disk over 90 %", "memory over 90 %"]);

/** The tone and the shape of a status word, in any case. */
export function statusLook(status: string): { tone: Tone; shape: Shape } {
  const word = status.toLowerCase();
  const tone = toneOf[word] ?? "neutral";
  const shape: Shape =
    word === "queued"
      ? "queued"
      : busy.has(word)
        ? "busy"
        : attention.has(word)
          ? "attention"
          : word === "unreachable"
            ? "unreachable"
            : tone === "critical"
              ? "failed"
              : tone === "good"
                ? "filled"
                : "hollow";
  return { tone, shape };
}

/** The 14px glyph, in currentColor. Decorative: the caller names it. */
function Glyph({ shape, className }: { shape: Shape; className?: string }) {
  const common = {
    "aria-hidden": true,
    viewBox: "0 0 14 14",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.5,
    strokeLinecap: "round" as const,
    className: cn("size-3.5 shrink-0", className),
    "data-shape": shape,
  };
  switch (shape) {
    case "filled":
      return (
        <svg {...common}>
          <circle cx="7" cy="7" r="5" fill="currentColor" stroke="none" />
        </svg>
      );
    case "busy":
      // A ring with a quarter arc that turns; it stands still under reduced motion (globals.css).
      return (
        <svg {...common}>
          <circle cx="7" cy="7" r="5.25" strokeOpacity="0.3" />
          <path d="M7 1.75a5.25 5.25 0 0 1 5.25 5.25" className="origin-center animate-status-turn" />
        </svg>
      );
    case "queued":
      return (
        <svg {...common}>
          <circle cx="7" cy="7" r="5.25" strokeDasharray="0.1 2.65" strokeWidth="1.75" />
        </svg>
      );
    case "failed":
      return (
        <svg {...common}>
          <circle cx="7" cy="7" r="5.25" />
          <path d="M5 5l4 4M9 5l-4 4" />
        </svg>
      );
    case "unreachable":
      return (
        <svg {...common}>
          <circle cx="7" cy="7" r="5.25" />
          <path d="M7 4.25v3.25" />
          <circle cx="7" cy="9.75" r="0.4" fill="currentColor" />
        </svg>
      );
    case "attention":
      return (
        <svg {...common} strokeLinejoin="round">
          <path d="M7 1.9 12.6 11.6H1.4Z" />
          <path d="M7 5.5v2.6" />
          <circle cx="7" cy="10" r="0.4" fill="currentColor" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <circle cx="7" cy="7" r="5" />
        </svg>
      );
  }
}

/**
 * A status as a glyph and its word, such as "● Running", without a tinted pill:
 * each kind of status has its own shape, and the glyph and the word keep the
 * word's color, never color alone. Pass the word to show, for example
 * `statusWords.server[s.status]`.
 */
export function StatusPill({ status }: { status: string }) {
  const { tone, shape } = statusLook(status);
  return (
    <span data-status className={cn("inline-flex items-center gap-1.5 font-medium whitespace-nowrap", tones[tone].word)}>
      <Glyph shape={shape} className={tones[tone].glyph} />
      {status}
    </span>
  );
}

/**
 * The glyph alone, for narrow places (the sidebar's counts): the word is its
 * accessible name and its tooltip.
 */
export function StatusGlyph({ status, className }: { status: string; className?: string }) {
  const { tone, shape } = statusLook(status);
  return (
    <span role="img" aria-label={status} title={status} data-status-glyph className={cn("inline-flex", className)}>
      <Glyph shape={shape} className={tones[tone].glyph} />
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

/** Every word with a tone of its own: the API's statuses and what needs attention. */
export const knownStatusWords = Object.keys(toneOf);
