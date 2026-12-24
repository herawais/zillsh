"use client";

import { ArrowDown, ArrowUp, ChevronDown, Download, WrapText } from "lucide-react";
import {
  memo,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { ListToolbar } from "@/components/kit/list-toolbar";
import { typing } from "@/components/kit/shell";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLinkItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Toggle } from "@/components/ui/toggle";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";
import { apiErrorMessage } from "@/lib/api/error-message";
import type { paths } from "@/lib/api/schema";
import { newLines, nextError, parseLines, showsAt, startsError, type Level, type ParsedLine } from "@/lib/odoo-log";
import { cn } from "@/lib/utils";

/** The newest page is asked again this often while it follows (open decision 22: poll, no stream). */
const EVERY = 2000;
/** The newest lines, the first page. */
const PAGE = 200;
/** "Load older" asks for this many lines before the oldest shown. */
const OLDER = 2000;
/** The search runs on the server this long after the last key. */
const SEARCH_WAIT = 400;

// The download is a file the browser saves, which the typed client cannot do; its
// path is still checked against the generated schema.
const DOWNLOAD = "/teams/{teamId}/instances/{instanceId}/log/download" satisfies keyof paths;

const ranges = [
  { value: "1h", label: "Last hour" },
  { value: "24h", label: "Last 24 hours" },
  { value: "7d", label: "Last 7 days" },
] as const;

const levelChoices: { value: Level; label: string }[] = [
  { value: "debug", label: "All levels" },
  { value: "info", label: "Info and above" },
  { value: "warning", label: "Warnings and above" },
  { value: "error", label: "Errors only" },
];

/**
 * Each level's own color, for its word: Odoo's terminal colors, in the dashboard's tokens.
 * DEBUG is Ink 2: the green primary would make it INFO's color, and the chart blue fails as text on Rail.
 */
const wordColor: Record<Level, string> = {
  debug: "text-muted-foreground",
  info: "text-status-good-text",
  warning: "text-status-warning-text",
  error: "text-status-critical-text",
};

// Wrapping is remembered in the browser; it wraps until turned off.
const WRAP_KEY = "zill_log_wrap";
const wrapListeners = new Set<() => void>();

/** The stored choice; null without one, or without storage (private browsing). */
function storedWrap() {
  try {
    return localStorage.getItem(WRAP_KEY);
  } catch {
    return null;
  }
}

function useWrap(): [boolean, (wrap: boolean) => void] {
  const wrap = useSyncExternalStore(
    (listener) => {
      wrapListeners.add(listener);
      return () => wrapListeners.delete(listener);
    },
    () => storedWrap() !== "0",
    () => true,
  );
  function setWrap(next: boolean) {
    try {
      localStorage.setItem(WRAP_KEY, next ? "1" : "0");
    } catch {
      // Private browsing without storage: it lasts the page.
    }
    for (const listener of wrapListeners) listener();
  }
  return [wrap, setWrap];
}

type Entry = { id: number; text: string };
/** The lines shown, oldest first, and the cursor of the oldest, for the lines before it; `noPod` when the cluster has no pod to read. */
type Shown = { entries: Entry[]; cursor: string | null; noPod?: boolean };

/** Lines as entries, each with the next id of `ids`: React's key, and what a jump goes to. */
const numbered = (ids: { current: number }, lines: string[]): Entry[] =>
  lines.map((text) => ({ id: ids.current++, text }));

/**
 * The instance's Odoo log (decision 0010, point 6), under its toolbar: the
 * server-side search, the level filter, previous and next error (`N`, `n`),
 * wrapping and the download. It follows the newest lines, asking every 2
 * seconds; scrolling up pauses it, and Resume goes back to the end. "Load
 * older", at the top, fetches 2000 lines before the oldest shown. Each line's
 * level word has its level's color, and error lines are tinted.
 *
 * In the cluster (`cluster`, for its words alone) it is the log of the pods
 * there now, and the search is plain text.
 */
export function InstanceLog({
  teamId,
  instanceId,
  cluster = false,
}: {
  teamId: string;
  instanceId: string;
  cluster?: boolean;
}) {
  const hintId = useId();
  const hydrated = useHydrated();
  const [log, setLog] = useState<Shown>();
  const [error, setError] = useState<string>();
  const [query, setQuery] = useState("");
  const [grep, setGrep] = useState("");
  const [least, setLeast] = useState<Level>("debug");
  const [follow, setFollow] = useState(true);
  const [current, setCurrent] = useState<number | null>(null);
  const [older, setOlder] = useState<"idle" | "loading" | { error: string }>("idle");
  const [wrap, setWrap] = useWrap();
  const panel = useRef<HTMLDivElement>(null);
  const ids = useRef(0);
  // Bumped when the search changes: answers asked before it are dropped.
  const generation = useRef(0);
  // Before older lines go on top: how far the view was from the bottom, to stay there.
  const anchor = useRef<number | null>(null);

  // The search runs once typing stops; a new search starts again from the newest lines.
  useEffect(() => {
    const next = query.trim();
    if (next === grep) return;
    const timer = setTimeout(
      () => {
        generation.current++;
        setGrep(next);
        setLog(undefined);
        setError(undefined);
        setOlder("idle");
        setCurrent(null);
        setFollow(true);
      },
      next ? SEARCH_WAIT : 0,
    );
    return () => clearTimeout(timer);
  }, [query, grep]);

  // While it follows: the newest page now, then 2 seconds after each ask, one at a time.
  useEffect(() => {
    if (!follow) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      const started = Date.now();
      const result = await api
        .GET("/teams/{teamId}/instances/{instanceId}/log", {
          params: { path: { teamId, instanceId }, query: { lines: PAGE, ...(grep && { grep }) } },
        })
        .catch(() => undefined);
      if (stopped) return;
      if (result?.data) {
        const page = result.data;
        setLog((shown) => {
          // Its log went with its pods: a stopped instance's, or one between two pods.
          if (page.pods?.length === 0) return shown?.noPod ? shown : { entries: [], cursor: null, noPod: true };
          if (shown) {
            if (shown.entries.length === 0 && page.lines.length === 0 && !shown.noPod) return shown;
            const tail = shown.entries.slice(-page.lines.length).map((entry) => entry.text);
            const added = newLines(tail, page.lines);
            if (added) {
              return added.length === 0 ? shown : { ...shown, entries: [...shown.entries, ...numbered(ids, added)] };
            }
          }
          // The first page, or more new lines than a page: start from this one.
          return { entries: numbered(ids, page.lines), cursor: page.cursor };
        });
        setError(undefined);
      } else {
        setError(result ? apiErrorMessage(result.error) : "The dashboard cannot be reached.");
        // A refused search (not a regular expression) is refused again: wait for another.
        if (result?.response.status === 400) {
          setLog((shown) => shown ?? { entries: [], cursor: null });
          return;
        }
      }
      timer = setTimeout(poll, Math.max(0, EVERY - (Date.now() - started)));
    }
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [teamId, instanceId, grep, follow]);

  async function loadOlder() {
    if (!log?.cursor || older === "loading") return;
    const asked = generation.current;
    setOlder("loading");
    setFollow(false);
    const result = await api
      .GET("/teams/{teamId}/instances/{instanceId}/log", {
        params: { path: { teamId, instanceId }, query: { lines: OLDER, before: log.cursor, ...(grep && { grep }) } },
      })
      .catch(() => undefined);
    if (asked !== generation.current) return;
    if (!result?.data) {
      setOlder({ error: result ? apiErrorMessage(result.error) : "The dashboard cannot be reached." });
      return;
    }
    const page = result.data;
    const element = panel.current;
    anchor.current = element ? element.scrollHeight - element.scrollTop : null;
    setLog((shown) => shown && { entries: [...numbered(ids, page.lines), ...shown.entries], cursor: page.cursor });
    setOlder("idle");
  }

  const parsed = useMemo(() => {
    const entries = log?.entries ?? [];
    return parseLines(entries.map((entry) => entry.text)).map((line, index) => ({ ...line, id: entries[index].id }));
  }, [log]);
  const shown = useMemo(() => parsed.filter((line) => showsAt(line, least)), [parsed, least]);
  const errors = useMemo(() => shown.filter(startsError).map((line) => line.id), [shown]);
  const at = current === null ? -1 : errors.indexOf(current);

  function jump(back: boolean) {
    const index = nextError(errors.length, at < 0 ? null : at, back);
    if (index === null) return;
    setCurrent(errors[index]);
    setFollow(false);
  }

  // `n` and Shift+N, outside fields and dialogs, as the `?` dialog lists them.
  const onJumpKey = useEffectEvent((back: boolean) => jump(back));
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
      if ((event.key !== "n" && event.key !== "N") || typing(event.target)) return;
      event.preventDefault();
      onJumpKey(event.key === "N");
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  // Older lines on top keep the view where it was; following keeps the newest line in view.
  useLayoutEffect(() => {
    const element = panel.current;
    if (!element) return;
    if (anchor.current !== null) {
      element.scrollTop = element.scrollHeight - anchor.current;
      anchor.current = null;
    } else if (follow) {
      element.scrollTop = element.scrollHeight;
    }
  }, [log, follow, least, wrap]);

  // A jump puts its error in the middle of the log's view.
  useLayoutEffect(() => {
    const element = panel.current;
    const line = element?.querySelector<HTMLElement>(`[data-id="${current}"]`);
    if (element && line) element.scrollTop = line.offsetTop - element.clientHeight / 2;
  }, [current]);

  function resume() {
    setCurrent(null);
    setFollow(true);
  }

  const download = DOWNLOAD.replace("{teamId}", encodeURIComponent(teamId)).replace(
    "{instanceId}",
    encodeURIComponent(instanceId),
  );
  const counter =
    errors.length === 0
      ? "No errors"
      : at >= 0
        ? `Error ${at + 1} of ${errors.length}`
        : `${errors.length} ${errors.length === 1 ? "error" : "errors"}`;

  return (
    // The log fills the content's height under its toolbar.
    <div className="flex flex-1 flex-col gap-4">
      <ListToolbar
        search={{ placeholder: "Search the log", value: query, onChange: setQuery, describedBy: hintId }}
        filters={
          <>
            <NativeSelect aria-label="Level" value={least} onChange={(event) => setLeast(event.target.value as Level)}>
              {levelChoices.map((choice) => (
                <NativeSelectOption key={choice.value} value={choice.value}>
                  {choice.label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <div role="group" aria-label="Errors" className="flex items-center gap-1">
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Previous error"
                aria-keyshortcuts="Shift+N"
                disabled={!hydrated || errors.length === 0}
                onClick={() => jump(true)}
              >
                <ArrowUp aria-hidden />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Next error"
                aria-keyshortcuts="N"
                disabled={!hydrated || errors.length === 0}
                onClick={() => jump(false)}
              >
                <ArrowDown aria-hidden />
              </Button>
              <span role="status" className="px-1 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                {counter}
              </span>
            </div>
            <Toggle variant="outline" aria-label="Wrap lines" pressed={wrap} onPressedChange={setWrap} disabled={!hydrated}>
              <WrapText aria-hidden />
              Wrap
            </Toggle>
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" />} disabled={!hydrated}>
                <Download aria-hidden />
                Download
                <ChevronDown aria-hidden />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-44">
                {ranges.map((range) => (
                  <DropdownMenuLinkItem key={range.value} render={<a href={`/api${download}?range=${range.value}`} download />}>
                    {range.label}
                  </DropdownMenuLinkItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
        end={
          follow ? (
            <span className="text-xs text-muted-foreground">Following new lines</span>
          ) : (
            <>
              <span className="text-xs text-muted-foreground">Paused</span>
              <Button type="button" variant="outline" onClick={resume}>
                Resume
              </Button>
            </>
          )
        }
      />
      <p id={hintId} className="text-xs text-muted-foreground">
        {cluster
          ? "From the pods running now: the log of a pod that was replaced or stopped is gone. The search takes plain text."
          : "The search takes a regular expression."}
      </p>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div
        ref={panel}
        role="log"
        aria-label="Odoo log"
        aria-live="off"
        tabIndex={0}
        data-wrap={wrap ? "" : undefined}
        onScroll={(event) => {
          const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
          if (follow && scrollHeight - scrollTop - clientHeight > 24) setFollow(false);
        }}
        className="relative min-h-80 flex-1 basis-0 overflow-auto rounded-lg border bg-card py-2 shadow-xs font-mono text-mono outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <div className={cn("flex flex-col", !wrap && "w-max min-w-full")}>
          {log && (
            <div className="px-4 pb-2 font-sans text-xs text-muted-foreground">
              {log.cursor ? (
                <span className="inline-flex items-center gap-2">
                  <Button type="button" variant="outline" size="xs" disabled={older === "loading"} onClick={loadOlder}>
                    {older === "loading" ? "Loading…" : "Load older"}
                  </Button>
                  {typeof older === "object" && <span className="text-destructive">{older.error}</span>}
                </span>
              ) : (
                log.entries.length > 0 && (grep ? "No older line matches the search." : cluster ? "The start of these pods' log." : "The start of the log.")
              )}
            </div>
          )}
          {shown.map((line) => (
            <Line
              key={line.id}
              id={line.id}
              text={line.text}
              level={line.level}
              start={line.word?.start ?? -1}
              end={line.word?.end ?? -1}
              wrap={wrap}
              current={line.id === current}
            />
          ))}
          {(!log || shown.length === 0) && (
            <p className="px-4 font-sans text-muted-foreground">
              {!log
                ? grep
                  ? "Searching the log…"
                  : "Loading the log…"
                : log.noPod
                  ? "No pod of this instance is running, so there is no log to show."
                  : log.entries.length === 0
                  ? grep
                    ? "No line matches the search."
                    : "The log is empty."
                  : "No line at this level. Choose another level to see more."}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * One line of the log: its level word (from `start` to `end`, -1 without one)
 * in its level's color; an error's lines tinted. Plain values, so a line that
 * didn't change isn't drawn again when new ones come.
 */
const Line = memo(function Line({
  id,
  text,
  level,
  start,
  end,
  wrap,
  current,
}: {
  id: number;
  text: string;
  level: ParsedLine["level"];
  start: number;
  end: number;
  wrap: boolean;
  current: boolean;
}) {
  return (
    <div
      data-line
      data-id={id}
      data-level={level ?? undefined}
      data-current={current ? "" : undefined}
      aria-current={current ? "true" : undefined}
      className={cn(
        "px-4",
        wrap ? "break-all whitespace-pre-wrap" : "whitespace-pre",
        level === "error" && "bg-status-critical-surface",
        current && "ring-2 ring-status-critical ring-inset",
      )}
    >
      {start >= 0 && level ? (
        <>
          {text.slice(0, start)}
          <span className={cn("font-medium", wordColor[level])}>{text.slice(start, end)}</span>
          {text.slice(end)}
        </>
      ) : (
        text
      )}
    </div>
  );
});
