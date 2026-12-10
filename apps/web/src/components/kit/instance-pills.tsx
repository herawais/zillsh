import { cn } from "@/lib/utils";

type Edition = "community" | "enterprise";

/** A tag, square-cornered so it never reads as a status. */
function Tag({ label, className }: { label: string; className: string }) {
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

/** Beside a production instance's name: its mail is sent, it is backed up daily, the stricter rules apply. */
export function ProductionPill() {
  return <Tag label="Production" className="bg-tag-production-surface text-tag-production-text" />;
}

/** An instance's edition: Enterprise when an Enterprise repository is attached, otherwise Community. */
export function EditionPill({ edition }: { edition: Edition }) {
  return edition === "enterprise" ? (
    <Tag label="Enterprise" className="bg-tag-enterprise-surface text-tag-enterprise-text" />
  ) : (
    <Tag label="Community" className="bg-status-neutral-surface text-status-neutral-text" />
  );
}

/** A repository's kind, on the Repositories tab: Addons, or Odoo Enterprise. */
export function RepositoryKindPill({ kind }: { kind: "addons" | "enterprise" }) {
  return kind === "enterprise" ? (
    <Tag label="Enterprise" className="bg-tag-enterprise-surface text-tag-enterprise-text" />
  ) : (
    <Tag label="Addons" className="bg-status-neutral-surface text-status-neutral-text" />
  );
}
