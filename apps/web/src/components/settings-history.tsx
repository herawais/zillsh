"use client";

import { ArrowLeft } from "lucide-react";
import { ActionsMenu, type MenuItem } from "@/components/kit/actions-menu";
import { CodeEditor } from "@/components/kit/code-editor";
import type { CodeLanguage } from "@/components/kit/code-theme";
import { StatusPill, statusWords } from "@/components/kit/status-pill";
import { Button } from "@/components/ui/button";
import type { components } from "@/lib/api/schema";
import { formatMoment, timeAgo } from "@/lib/format";

type Version = components["schemas"]["SettingsVersionDto"];

/** "Version of Dec 10, 2026, 2:02 PM UTC": how the page names a version. */
export const versionName = (version: Version) => `Version of ${formatMoment(version.createdAt)}`;

/** The same, inside a sentence: "the version of Dec 10, 2026, 2:35 PM UTC". */
export const theVersion = (version: Version) => `the version of ${formatMoment(version.createdAt)}`;

const author = (version: Version) => version.createdBy?.name ?? "A removed user";

/** Beside the file's current version, in its history. */
function CurrentTag() {
  return (
    <span className="inline-flex items-center rounded-md bg-tag-production-surface px-2 py-0.5 text-xs leading-4 font-semibold text-tag-production-text">
      Current
    </span>
  );
}

/**
 * A settings file's versions, newest first, in its section's panel: when, who,
 * and whether it applied, failed or is applying. A version opens from its time;
 * its "⋯" compares it with the current file or restores it (both full width,
 * through the same review as an edit). The current and the applying one only open.
 */
export function SettingsHistory({
  fileName,
  versions,
  now,
  currentId,
  canRestore,
  onBack,
  onOpen,
  onCompare,
  onRestore,
}: {
  fileName: string;
  versions: Version[] | "loading" | "error";
  /** When the versions were read, for "3 min ago". */
  now: number;
  /** The applied version, the file as it is. */
  currentId: string | null;
  /** False while a version applies, or before the instance has a database: nothing can be restored then. */
  canRestore: boolean;
  onBack(): void;
  onOpen(version: Version): void;
  onCompare(version: Version): void;
  onRestore(version: Version): void;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">History of {fileName}</h3>
        {Array.isArray(versions) && <span className="text-[13px] text-muted-foreground tabular-nums">{versions.length}</span>}
        <Button type="button" variant="outline" className="ml-auto h-8 px-3 font-semibold" onClick={onBack}>
          <ArrowLeft aria-hidden />
          Back to the editor
        </Button>
      </div>
      <p className="text-[13px] text-muted-foreground">
        Every version saved, newest first, including those that failed. The last 50 are kept.
      </p>
      {versions === "loading" ? (
        <p role="status" className="rounded-lg border px-3 py-6 text-center text-muted-foreground">
          Loading…
        </p>
      ) : versions === "error" ? (
        <p role="alert" className="rounded-lg border px-3 py-6 text-center text-destructive">
          The history could not be loaded. Try again.
        </p>
      ) : versions.length === 0 ? (
        <p className="rounded-lg border px-3 py-6 text-center text-muted-foreground">
          No version yet: the first change you apply starts the history.
        </p>
      ) : (
        <ul aria-label={`Versions of ${fileName}`} className="divide-y rounded-lg border">
          {versions.map((version) => {
            const current = version.id === currentId;
            const menu: MenuItem[] = [{ label: "View", onClick: () => onOpen(version) }];
            if (!current && version.status !== "pending") {
              menu.push({ label: "Compare with the current file", onClick: () => onCompare(version) });
              if (canRestore) menu.push({ label: "Restore this version", onClick: () => onRestore(version) });
            }
            return (
              <li key={version.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 pr-1.5 pl-3">
                <StatusPill status={statusWords.settings[version.status]} />
                <button
                  type="button"
                  onClick={() => onOpen(version)}
                  className="text-left font-semibold underline-offset-4 hover:underline focus-visible:underline focus-visible:outline-none"
                >
                  {formatMoment(version.createdAt)}
                </button>
                <span className="text-[13px] text-muted-foreground">
                  {timeAgo(version.createdAt, now)} · {author(version)}
                </span>
                {current && <CurrentTag />}
                <span className="ml-auto">
                  <ActionsMenu appearance="ghost" label={`Actions for ${theVersion(version)}`} items={menu} />
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/**
 * One version, read-only, in the section's panel: its text, who saved it, and
 * for a failed one why. Compare and Restore when it is neither current nor applying.
 */
export function VersionView({
  version,
  now,
  current,
  canRestore,
  language,
  onBack,
  onCompare,
  onRestore,
}: {
  version: Version;
  /** When the version was read, for "3 min ago". */
  now: number;
  current: boolean;
  canRestore: boolean;
  language: CodeLanguage;
  onBack(): void;
  onCompare(): void;
  onRestore(): void;
}) {
  const name = versionName(version);
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">{name}</h3>
        <StatusPill status={statusWords.settings[version.status]} />
        {current && <CurrentTag />}
        <Button type="button" variant="outline" className="ml-auto h-8 px-3 font-semibold" onClick={onBack}>
          <ArrowLeft aria-hidden />
          Back to history
        </Button>
      </div>
      <p className="text-[13px] text-muted-foreground">
        Saved by {author(version)}, {timeAgo(version.createdAt, now)}.
      </p>
      {version.status === "failed" && version.error && (
        <pre
          aria-label="Why it failed"
          className="max-h-60 overflow-auto rounded-lg bg-status-critical-surface p-3 font-mono text-xs whitespace-pre-wrap text-status-critical-text"
        >
          {version.error}
        </pre>
      )}
      <CodeEditor value={version.text} language={language} readOnly aria-label={name} />
      {!current && version.status !== "pending" && (
        <div className="flex flex-wrap justify-end gap-3">
          <Button type="button" variant="outline" className="h-9 px-3.5 font-semibold" onClick={onCompare}>
            Compare with the current file
          </Button>
          {canRestore && (
            <Button type="button" variant="outline" className="h-9 px-3.5 font-semibold" onClick={onRestore}>
              Restore this version
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
