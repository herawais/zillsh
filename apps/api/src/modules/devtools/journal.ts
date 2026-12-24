// The journalctl commands behind an instance's log (T-089): a page of it, older
// pages by cursor, a search, and a download. Each is an argument array, run by
// SshExec, which quotes every argument: the search text is one argument, never
// part of a shell line. Pure, so the rules are unit-tested.

/** journalctl's cursor, as `--show-cursor` prints it: hex fields only. */
export const CURSOR =
  /^s=[0-9a-f]{32};i=[0-9a-f]+;b=[0-9a-f]{32};m=[0-9a-f]+;t=[0-9a-f]+;x=[0-9a-f]+$/;
export const CURSOR_MAX = 256;
export const GREP_MAX = 200;
/** Printable text only: no newline or other control character. */
export const GREP_TEXT = /^[^\p{Cc}]+$/u;
export const LINES_MAX = 2000;

/** The download's ranges, as journalctl's `--since`. */
export const LOG_RANGES = { '1h': '-1h', '24h': '-24h', '7d': '-7d' } as const;
export type LogRange = keyof typeof LOG_RANGES;
/** The same in seconds, for Kubernetes. */
export const RANGE_SECONDS: Record<LogRange, number> = {
  '1h': 3600,
  '24h': 24 * 3600,
  '7d': 7 * 24 * 3600,
};
/** A download stops after 50 MB, with a last line saying so. */
export const DOWNLOAD_MAX_BYTES = 50 * 1024 * 1024;

const INSTANCE_ID = /^[a-z0-9]{8}$/;
const PREFIX = '-- cursor: ';

export interface LogQuery {
  lines: number;
  /** Lines before this cursor; the newest when left out. */
  before?: string;
  /** Only lines matching it: journalctl --grep. */
  grep?: string;
}

const unit = (instanceId: string) => {
  if (!INSTANCE_ID.test(instanceId)) throw new Error('Not an instance id');
  return `zill-odoo@${instanceId}.service`;
};

/**
 * A page of the log: the newest `lines` entries, before `before` when given,
 * matching `grep` when given. journalctl reads backwards (--reverse), so -n
 * takes the newest, and the cursor it prints last is the oldest shown. The
 * checks repeat the request's validation, so nothing else reaches the server.
 */
export function logCommand(instanceId: string, query: LogQuery): string[] {
  const { lines, before, grep } = query;
  if (!Number.isInteger(lines) || lines < 1 || lines > LINES_MAX)
    throw new Error(`lines must be 1 to ${LINES_MAX}`);
  if (
    before !== undefined &&
    !(before.length <= CURSOR_MAX && CURSOR.test(before))
  )
    throw new Error('Not a journal cursor');
  if (grep !== undefined && !(grep.length <= GREP_MAX && GREP_TEXT.test(grep)))
    throw new Error(`grep must be 1 to ${GREP_MAX} printable characters`);
  return [
    'sudo',
    '-n',
    'journalctl',
    '-u',
    unit(instanceId),
    '-q',
    '--reverse',
    '-n',
    String(lines),
    '--show-cursor',
    ...(before === undefined ? [] : [`--after-cursor=${before}`]),
    ...(grep === undefined ? [] : [`--grep=${grep}`]),
    '--no-pager',
    '-o',
    'short-iso',
  ];
}

/** The download: everything since the range's start, oldest first. */
export function downloadCommand(instanceId: string, range: LogRange): string[] {
  const since = LOG_RANGES[range];
  if (!since) throw new Error('Not a range');
  return [
    'sudo',
    '-n',
    'journalctl',
    '-u',
    unit(instanceId),
    '-q',
    `--since=${since}`,
    '--no-pager',
    '-o',
    'short-iso',
  ];
}

/**
 * logCommand's output, oldest line first. An entry's continuation lines,
 * indented, stay after it. The cursor is the oldest line's, for the page
 * before it; null when there is none: the page was not full, so nothing older
 * is left (or nothing older matches).
 */
export function parseLog(
  stdout: string,
  asked: number,
): { lines: string[]; cursor: string | null } {
  const rows = stdout.split('\n').filter(Boolean);
  const last = rows.at(-1);
  const cursor = last?.startsWith(PREFIX) ? last.slice(PREFIX.length) : null;
  if (cursor !== null) rows.pop();
  const entries: string[][] = [];
  for (const row of rows) {
    const entry = entries.at(-1);
    if (entry && /^\s/.test(row)) entry.push(row);
    else entries.push([row]);
  }
  return {
    lines: entries.reverse().flat(),
    cursor: entries.length < asked ? null : cursor,
  };
}

/**
 * What a failed journalctl means: with a search, exit 1 and nothing on stderr
 * is no match; a bad pattern or cursor is the request's fault; anything else
 * is the server's.
 */
export function logFailure(result: {
  exitCode: number | null;
  stderr: string;
}): 'empty' | { badRequest: string } | 'unavailable' {
  const stderr = result.stderr.trim();
  if (result.exitCode === 1 && !stderr) return 'empty';
  if (stderr.startsWith('Bad pattern'))
    return { badRequest: `grep is not a valid regular expression: ${stderr}` };
  if (stderr.startsWith('Failed to seek to cursor'))
    return { badRequest: "before is not a cursor of this instance's log" };
  return 'unavailable';
}

/** The last line of a download cut at DOWNLOAD_MAX_BYTES. */
export const cutLine = (range: LogRange, how = 'over SSH') =>
  `\n-- Zillsh: the download stopped at ${DOWNLOAD_MAX_BYTES / 1024 / 1024} MB. The log of the last ${range} is longer: download a shorter range for the newest lines, or read it ${how}. --\n`;
