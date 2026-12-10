"use client";

import { CircleCheck, CircleX, History, Info, LoaderCircle, X } from "lucide-react";
import { useEffect, useEffectEvent, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { CodeEditor } from "@/components/kit/code-editor";
import { ConfirmDialog } from "@/components/kit/confirm-dialog";
import { DiffView } from "@/components/kit/diff-view";
import { FormFooter } from "@/components/kit/form-footer";
import { FormSection } from "@/components/kit/form-section";
import { RepositoryKindPill } from "@/components/kit/instance-pills";
import { useLiveEvents } from "@/components/live/use-live-events";
import { LogPanel } from "@/components/log-panel";
import { SettingsHistory, theVersion, VersionView, versionName } from "@/components/settings-history";
import { Button } from "@/components/ui/button";
import { useRunLog } from "@/hooks/use-run-log";
import { api } from "@/lib/api/client";
import { apiErrorMessage } from "@/lib/api/error-message";
import type { components } from "@/lib/api/schema";
import { odooConfHints } from "@/lib/odoo-conf-keys";
import { cn } from "@/lib/utils";

type SettingsFileDto = components["schemas"]["SettingsFileDto"];
type Version = components["schemas"]["SettingsVersionDto"];
type Problem = components["schemas"]["SettingsProblemDto"];
type Refused = components["schemas"]["SettingsRefusedDto"];
type RepositoryRequirements = components["schemas"]["RepositoryRequirementsDto"];
type InstanceConflict = components["schemas"]["InstanceConflictDto"];
export type SettingsKind = SettingsFileDto["kind"];

/** What each file is called, and how it is edited. */
const FILES = {
  "odoo-conf": {
    name: "odoo.conf",
    language: "ini",
    hints: odooConfHints,
    lockedReason:
      "Zillsh writes this line from the instance: its database, ports, paths and, while mail is caught, the mail catcher. A save that changes it is refused.",
    help: "Zillsh's lines come first, locked. Rest the pointer on a key to see what it does.",
    readOnlyHelp:
      "Read-only: only owners and admins change it. Values of keys with pass, secret, token or key in their name read ********.",
  },
  requirements: {
    name: "requirements.txt",
    language: "requirements",
    hints: {},
    lockedReason: undefined,
    help: "One requirement per line, as pip reads them, at most 100.",
    readOnlyHelp: "Read-only: only owners and admins change it.",
  },
} as const;

/**
 * Where the section is: the editor; the history, or one version of it, in the
 * panel; or a diff at full width, to review a change before applying it
 * (`review`, an edit or a restore) or to compare a version with the current file.
 */
type View =
  | { name: "edit" }
  | { name: "history" }
  | { name: "version"; version: Version }
  | { name: "compare"; version: Version }
  | { name: "review"; text: string; restoring?: Version };

/** The file as the API last gave it, and the editor's text with the version it started from. */
type Editing = { file: SettingsFileDto; draft: string; basedOn: string | null };

/** The answer to the last save, shown in the panel. */
type Notice = { kind: "conflict"; message: string } | { kind: "error"; message: string } | { kind: "unchanged" };

/** A save waiting for the production confirm. */
type Save = { text: string; basedOn: string | null; restoring?: Version };

/** A line that sets an smtp_* option, which mail caught off production leaves out of odoo.conf. */
const SMTP_LINE = /^[ \t]*smtp_[a-z0-9_]*[ \t]*=/m;

/**
 * One of an instance's settings files, odoo.conf or requirements.txt, as a
 * section of its Settings tab. Owners and admins edit it in a CodeEditor
 * (Zillsh's odoo.conf lines first, locked), then **Review changes** shows the
 * live file against the edit side by side at full width, and **Apply and
 * restart** saves it (after a confirm on production). The version then applies
 * on the server: the editor is read-only and says "Applying…", with its run's
 * log a click away, and the outcome shows in place, live. A failed version
 * shows why until a newer one applies, and the previous file stays in place.
 * **History** lists the versions; one can be viewed, compared with the current
 * file, or restored through the same review.
 *
 * Developers read the file, with secrets masked by the API, and the notices, with
 * their View log and Dismiss; no button that changes anything (Review, Apply,
 * History's Restore). Each section's footer shows only once its form has changes,
 * while it applies, after a failure, or in a review.
 * Before the instance's first update created its database, the file can't be
 * changed yet.
 */
export function SettingsFile({
  teamId,
  instance,
  kind,
  title,
  description,
  initial,
  canEdit,
  hasDatabase,
}: {
  teamId: string;
  instance: { id: string; name: string; serverId: string; production: boolean };
  kind: SettingsKind;
  title: string;
  description: ReactNode;
  initial: SettingsFileDto;
  canEdit: boolean;
  /** Whether an update has created the instance's database: the API refuses a save before. */
  hasDatabase: boolean;
}) {
  const meta = FILES[kind];
  const id = useId();
  const [{ file, draft, basedOn }, setEditing] = useState<Editing>({
    file: initial,
    draft: initial.text,
    basedOn: initial.versionId,
  });
  const [view, setView] = useState<View>({ name: "edit" });
  const [problems, setProblems] = useState<Problem[] | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState<Save | null>(null);
  // A 409 said there is no database yet, whatever the page was rendered with.
  const [refusedNoDatabase, setRefusedNoDatabase] = useState(false);
  // The failed version closed for this page view; it comes back on reload.
  const [dismissed, setDismissed] = useState<string | null>(null);
  // The version this page saw applying, to say "Applied" once it has.
  const [watched, setWatched] = useState<string | null>(initial.pending?.versionId ?? null);
  // The applying version's text, which the file itself doesn't carry.
  const [applyingText, setApplyingText] = useState<{ versionId: string; text: string } | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  const [versions, setVersions] = useState<{ rows: Version[] | "loading" | "error"; at: number }>({
    rows: "loading",
    at: 0,
  });
  const requests = useRef(0);

  const path = { teamId, instanceId: instance.id, kind };
  const applying = file.pending !== null;
  const noDatabase = !hasDatabase || refusedNoDatabase;
  const editable = canEdit && !noDatabase && !applying;
  const dirty = editable && draft !== file.text;
  const pendingText =
    file.pending && applyingText?.versionId === file.pending.versionId ? applyingText.text : null;
  const shownText = applying ? (pendingText ?? file.text) : canEdit ? draft : file.text;
  const failed = !applying && file.lastFailed && file.lastFailed.versionId !== dismissed ? file.lastFailed : null;
  const applied = !applying && watched !== null && file.versionId === watched;

  /** Takes a newer file: a clean editor follows it, one with unsaved changes keeps them. */
  function adopt(next: SettingsFileDto) {
    if (next.pending) setWatched(next.pending.versionId);
    setEditing((current) => {
      const clean = current.draft === current.file.text || current.draft === next.text;
      return clean
        ? { file: next, draft: next.text, basedOn: next.versionId }
        : { file: next, draft: current.draft, basedOn: current.basedOn };
    });
  }

  async function refetch() {
    const request = ++requests.current;
    const { data } = await api
      .GET("/teams/{teamId}/instances/{instanceId}/settings/{kind}", { params: { path } })
      .catch(() => ({ data: undefined })); // the next event or poll reads again
    if (data && request === requests.current) adopt(data);
  }

  async function loadVersions() {
    const { data } = await api
      .GET("/teams/{teamId}/instances/{instanceId}/settings/{kind}/versions", {
        params: { path, query: { limit: 50 } },
      })
      .catch(() => ({ data: undefined }));
    setVersions({ rows: data ?? "error", at: Date.now() });
  }

  // Read again when shown (a hidden page hears no events), on this instance's
  // settings and instance changes (a save, a run's end, an update), and after a reconnect.
  const onShown = useEffectEvent(() => void refetch());
  useEffect(() => {
    const first = setTimeout(() => onShown());
    return () => clearTimeout(first);
  }, []);
  useLiveEvents((event) => {
    const ours =
      event.type === "reset" ||
      (event.type === "changed" &&
        ((event.kind === "settings" && event.instanceId === instance.id) ||
          (event.kind === "instance" && event.id === instance.id)));
    if (!ours) return;
    void refetch();
    if (view.name === "history") void loadVersions();
  });

  // The applying version's text, when this page didn't save it: the newest version.
  const pendingId = file.pending?.versionId ?? null;
  const knownId = applyingText?.versionId ?? null;
  useEffect(() => {
    if (!pendingId || knownId === pendingId) return;
    let stopped = false;
    api
      .GET("/teams/{teamId}/instances/{instanceId}/settings/{kind}/versions", {
        params: { path: { teamId, instanceId: instance.id, kind }, query: { limit: 1 } },
      })
      .then(({ data }) => {
        const newest = data?.[0];
        if (!stopped && newest?.id === pendingId) setApplyingText({ versionId: pendingId, text: newest.text });
      })
      .catch(() => {});
    return () => {
      stopped = true;
    };
  }, [pendingId, knownId, teamId, instance.id, kind]);

  // The applying run, followed to its end; or a failed one's log, when opened.
  const runId = file.pending?.runId ?? (logOpen ? (failed?.runId ?? null) : null);
  const log = useRunLog(teamId, instance.serverId, runId, applying || logOpen);
  // Should the end of the run go unheard, the log that saw it end reads the file again.
  const runEnded = applying && log?.done === true && log.id === file.pending?.runId;
  const onRunEnded = useEffectEvent(() => void refetch());
  useEffect(() => {
    if (!runEnded) return;
    const first = setTimeout(() => onRunEnded(), 500);
    const again = setInterval(() => onRunEnded(), 2000);
    return () => {
      clearTimeout(first);
      clearInterval(again);
    };
  }, [runEnded]);

  async function apply({ text, basedOn: from, restoring }: Save) {
    setSaving(true);
    setNotice(null);
    setProblems(null);
    try {
      const { data, error, response } = await api.PUT("/teams/{teamId}/instances/{instanceId}/settings/{kind}", {
        params: { path },
        body: { text, basedOn: from },
      });
      if (response.status === 202 && data?.version) {
        const versionId = data.version.id;
        requests.current++; // a read still on its way is older than this answer
        setApplyingText({ versionId, text });
        setWatched(versionId);
        setDismissed(null);
        setLogOpen(false);
        setEditing((current) => ({ ...current, file: { ...current.file, pending: { versionId, runId: data.runId } } }));
        setView({ name: "edit" });
        return;
      }
      if (response.ok) {
        setNotice({ kind: "unchanged" });
        setView({ name: "edit" });
        return;
      }
      if (response.status === 400 && error) {
        const refused = error as Refused;
        if (restoring) {
          setNotice({ kind: "error", message: refused.message.join(" ") });
        } else {
          setProblems(refused.errors);
          setView({ name: "edit" });
        }
        return;
      }
      const message = apiErrorMessage(error);
      // A 409 says why in its code (docs/api/README.md, Settings files).
      const code = response.status === 409 ? (error as Partial<InstanceConflict> | undefined)?.code : undefined;
      if (code === "no_database") {
        setRefusedNoDatabase(true);
        setView({ name: "edit" });
      } else if (code === "conflict") {
        setNotice({ kind: "conflict", message });
        setView({ name: "edit" });
      } else {
        setNotice({ kind: "error", message });
      }
    } catch {
      setNotice({ kind: "error", message: "The dashboard cannot be reached. Try again." });
    } finally {
      setSaving(false);
    }
  }

  /** After a 409 conflict: the file as it is now, in place of the edit. */
  async function reload() {
    setNotice(null);
    setProblems(null);
    const request = ++requests.current;
    const { data } = await api
      .GET("/teams/{teamId}/instances/{instanceId}/settings/{kind}", { params: { path } })
      .catch(() => ({ data: undefined }));
    if (!data || request !== requests.current) {
      setNotice({ kind: "error", message: "The file could not be read again. Try again." });
      return;
    }
    if (data.pending) setWatched(data.pending.versionId);
    setEditing({ file: data, draft: data.text, basedOn: data.versionId });
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (view.name === "edit") {
      if (!dirty) return;
      setNotice(null);
      setView({ name: "review", text: draft });
    } else if (view.name === "compare") {
      setView({ name: "review", text: view.version.text, restoring: view.version });
    } else if (view.name === "review") {
      // A restore starts from the file as it is now; an edit from the version it was made on.
      const save = { text: view.text, basedOn: view.restoring ? file.versionId : basedOn, restoring: view.restoring };
      if (instance.production) setConfirming(save);
      else void apply(save);
    }
  }

  function openHistory() {
    setNotice(null);
    setView({ name: "history" });
    setVersions({ rows: "loading", at: 0 });
    void loadVersions();
  }

  const restore = (version: Version) => {
    setNotice(null);
    setView({ name: "review", text: version.text, restoring: version });
  };

  const wide = view.name === "review" || view.name === "compare";
  const helpId = `${id}-help`;

  // The answer to the last save shows wherever it was made, the diff included.
  const answers = (
    <>
      {notice?.kind === "conflict" && (
        <Notice
          tone="critical"
          title="Someone else changed this file"
          action={
            <Button type="button" variant="outline" className="h-8 px-3 font-semibold" onClick={() => void reload()}>
              Reload
            </Button>
          }
        >
          {notice.message}
        </Notice>
      )}
      {notice?.kind === "error" && <Notice tone="critical">{notice.message}</Notice>}
      {notice?.kind === "unchanged" && <Notice tone="neutral">Nothing changed, so nothing was applied.</Notice>}
    </>
  );

  // The file's state, above the editor only, so a diff stays in view.
  const notices = (
    <>
      {applying && (
        <Notice tone="busy" title="Applying…">
          Odoo restarts with this {meta.name}; the outcome shows here.{" "}
          <LogLink open={logOpen} onToggle={() => setLogOpen((open) => !open)} />
        </Notice>
      )}
      {failed && (
        <Notice
          tone="critical"
          title="The last change failed"
          onDismiss={() => {
            setDismissed(failed.versionId);
            setLogOpen(false);
          }}
        >
          The previous file is still in place.{" "}
          {failed.runId && <LogLink open={logOpen} onToggle={() => setLogOpen((open) => !open)} />}
          <pre
            aria-label="Why it failed"
            className="mt-2 max-h-60 overflow-auto rounded-lg bg-status-critical-surface p-3 font-mono text-xs whitespace-pre-wrap text-status-critical-text"
          >
            {failed.error}
          </pre>
        </Notice>
      )}
      {applied && (
        <Notice tone="good" title="Applied" onDismiss={() => setWatched(null)}>
          Odoo restarted with this {meta.name}.
        </Notice>
      )}
      {noDatabase && (
        <Notice tone="neutral">Available once the instance&apos;s first update has created its database</Notice>
      )}
      {answers}
      {logOpen && runId && (
        <LogPanel log={log?.log ?? ""} label={`Log of the ${meta.name} run`} empty={log ? "Waiting for output…" : "Loading the log…"} />
      )}
    </>
  );

  const editor = (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex min-h-7 items-center gap-2">
        <span id={`${id}-label`} className="font-mono text-sm font-medium">
          {meta.name}
        </span>
        {canEdit && (
          <Button type="button" variant="outline" size="sm" className="ml-auto font-semibold" onClick={openHistory}>
            <History aria-hidden />
            History
          </Button>
        )}
      </div>
      <CodeEditor
        value={shownText}
        onChange={(text) => {
          setEditing((current) => ({ ...current, draft: text }));
          setWatched(null);
          setNotice((current) => (current?.kind === "unchanged" ? null : current));
        }}
        language={meta.language}
        locked={file.managed}
        lockedReason={meta.lockedReason}
        hints={meta.hints}
        readOnly={!editable}
        problems={problems ?? undefined}
        aria-labelledby={`${id}-label`}
        aria-describedby={helpId}
      />
      <p id={helpId} className="text-[13px] text-muted-foreground">
        {canEdit ? meta.help : meta.readOnlyHelp}
      </p>
      {kind === "odoo-conf" && !instance.production && SMTP_LINE.test(shownText) && (
        <p className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
          <Info aria-hidden className="size-3.5 shrink-0" />
          <span>
            <span className="font-mono">smtp_*</span> lines apply once Production is on
          </span>
        </p>
      )}
      {problems && problems.length > 0 && (
        <div role="alert" className="flex flex-col gap-0.5 text-sm text-destructive">
          <span className="font-semibold">
            {problems.length === 1 ? "Fix this problem" : `Fix these ${problems.length} problems`}, then review again:
          </span>
          <ul className="ml-4 list-disc">
            {problems.map((problem, index) => (
              <li key={index}>{problem.line === null ? problem.message : `Line ${problem.line}: ${problem.message}`}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );

  const repositories = file.repositories;
  const versionRows = versions.rows;

  let panel: ReactNode;
  let sectionDescription = description;
  if (view.name === "edit") {
    panel = (
      <>
        {notices}
        {repositories ? (
          <div className="grid gap-5 xl:grid-cols-2">
            {editor}
            <RepositoriesRequirements repositories={repositories} />
          </div>
        ) : (
          editor
        )}
      </>
    );
  } else if (view.name === "history") {
    panel = (
      <SettingsHistory
        fileName={meta.name}
        versions={versionRows}
        now={versions.at}
        currentId={file.versionId}
        canRestore={editable}
        onBack={() => setView({ name: "edit" })}
        onOpen={(version) => setView({ name: "version", version })}
        onCompare={(version) => setView({ name: "compare", version })}
        onRestore={restore}
      />
    );
  } else if (view.name === "version") {
    panel = (
      <VersionView
        version={view.version}
        now={versions.at}
        current={view.version.id === file.versionId}
        canRestore={editable}
        language={meta.language}
        onBack={() => setView({ name: "history" })}
        onCompare={() => setView({ name: "compare", version: view.version })}
        onRestore={() => restore(view.version)}
      />
    );
  } else {
    const other = view.name === "compare" ? view.version : view.restoring;
    sectionDescription =
      view.name === "compare"
        ? `The current ${meta.name} on the left, ${theVersion(view.version)} on the right.`
        : other
          ? `Restoring ${theVersion(other)}: the live file on the left, that version on the right. Apply and restart saves it as a new version and restarts Odoo.`
          : `Your change to ${meta.name}: the live file on the left, your edit on the right. Apply and restart saves it as a new version and restarts Odoo.`;
    panel = (
      <>
        {answers}
        <DiffView
          before={file.text}
          after={view.name === "compare" ? view.version.text : view.text}
          beforeLabel="Live file"
          afterLabel={other ? versionName(other) : "Your edit"}
          language={meta.language}
          label={view.name === "compare" ? "Comparison" : "Review"}
        />
      </>
    );
  }

  let footer: ReactNode = null;
  if (canEdit && view.name === "edit" && !noDatabase) {
    footer = (
      <FormFooter
        dirty={dirty}
        saving={applying}
        onlyWhenDirty={!failed}
        savingLabel="Applying…"
        submitLabel="Review changes"
        onCancel={() => {
          setEditing((current) => ({ ...current, draft: current.file.text, basedOn: current.file.versionId }));
          setProblems(null);
          setNotice(null);
        }}
      />
    );
  } else if (view.name === "review") {
    footer = (
      <FormFooter
        dirty={!view.restoring}
        saving={saving}
        requireChanges={false}
        shortcut={false}
        cancelLabel="Back"
        submitLabel="Apply and restart"
        onCancel={() => {
          setNotice(null);
          setView(view.restoring ? { name: "version", version: view.restoring } : { name: "edit" });
        }}
      />
    );
  } else if (view.name === "compare") {
    footer = (
      <FormFooter
        dirty={false}
        saving={false}
        requireChanges={false}
        shortcut={false}
        cancelLabel="Back"
        submitLabel="Restore this version"
        onCancel={() => setView({ name: "version", version: view.version })}
      />
    );
  }

  return (
    <>
      <form method="post" onSubmit={onSubmit} data-settings-file={kind} className="flex flex-col gap-5">
        <FormSection title={title} description={sectionDescription} wide={wide}>
          {panel}
        </FormSection>
        {footer}
      </form>
      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(open) => !open && setConfirming(null)}
        title={`Apply and restart ${instance.name}?`}
        description={`${instance.name} is production. Odoo restarts with the new ${meta.name}, so open sessions reconnect. If it doesn't start with it, the previous file comes back.`}
        confirmLabel="Apply and restart"
        onConfirm={async () => {
          if (confirming) await apply(confirming);
        }}
      />
    </>
  );
}

/**
 * A notice at the top of the section's panel: applying (busy), applied (good),
 * failed (critical), or a plain one. Its icon and title say what it is, never its
 * color alone.
 */
function Notice({
  tone,
  title,
  action,
  onDismiss,
  children,
}: {
  tone: "busy" | "good" | "critical" | "neutral";
  title?: string;
  action?: ReactNode;
  onDismiss?(): void;
  children: ReactNode;
}) {
  const icon = {
    busy: <LoaderCircle aria-hidden className="mt-0.5 size-4 shrink-0 animate-spin text-status-warning-text" />,
    good: <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-status-good-text" />,
    critical: <CircleX aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />,
    neutral: <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />,
  }[tone];
  return (
    <div
      role={tone === "critical" ? "alert" : "status"}
      data-notice={tone}
      className={cn(
        "flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm",
        tone === "critical" && "border-destructive/40",
        tone === "busy" && "bg-status-warning-surface/60",
        tone === "good" && "bg-status-good-surface/60",
      )}
    >
      {icon}
      <div className="flex min-w-0 grow flex-col gap-0.5">
        {title && <span className={cn("font-semibold", tone === "critical" && "text-destructive")}>{title}</span>}
        <div className="text-muted-foreground">{children}</div>
      </div>
      {action}
      {onDismiss && (
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Dismiss" className="-mt-0.5 -mr-1" onClick={onDismiss}>
          <X aria-hidden />
        </Button>
      )}
    </div>
  );
}

/** The run's log, shown under the notices: "View log" opens it, "Hide log" closes it. */
function LogLink({ open, onToggle }: { open: boolean; onToggle(): void }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      className="font-semibold text-primary underline-offset-4 hover:underline focus-visible:underline focus-visible:outline-none"
    >
      {open ? "Hide log" : "View log"}
    </button>
  );
}

/**
 * Beside the instance's own requirements.txt: each attached repository's, as its
 * last update found it, read-only. "None" when it has none.
 */
function RepositoriesRequirements({ repositories }: { repositories: RepositoryRequirements[] }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex min-h-7 items-center">
        <span className="text-sm font-medium">The repositories&apos; own</span>
      </div>
      {repositories.length === 0 ? (
        <p className="rounded-lg border border-dashed px-3 py-4 text-[13px] text-muted-foreground">
          No repository is attached. An attached repository&apos;s own requirements.txt shows here.
        </p>
      ) : (
        repositories.map((repository) => (
          <div
            key={repository.id}
            role="group"
            aria-label={`requirements.txt of ${repository.name}`}
            className="min-w-0 overflow-hidden rounded-lg border bg-muted/40"
          >
            <div className="flex min-w-0 items-center gap-2 border-b px-3 py-2">
              <span className="truncate font-mono text-[13px] font-medium">{repository.name}</span>
              <RepositoryKindPill kind={repository.kind} />
            </div>
            {repository.requirements === null ? (
              <p className="px-3 py-2.5 text-[13px] text-muted-foreground">Not in an update yet</p>
            ) : repository.requirements.trim() === "" ? (
              <p className="px-3 py-2.5 text-[13px] text-muted-foreground">None</p>
            ) : (
              <pre className="overflow-x-auto px-3 py-2.5 font-mono text-[13px] whitespace-pre-wrap">{repository.requirements}</pre>
            )}
          </div>
        ))
      )}
      <p className="text-[13px] text-muted-foreground">
        Read-only: each repository&apos;s requirements.txt at its last update, installed with yours.
      </p>
    </div>
  );
}
