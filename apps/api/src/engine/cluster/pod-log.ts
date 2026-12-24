// The log of an instance's Odoo pods (T-140), read as journal.ts reads a
// server's. Kubernetes gives a container's output from its start or its last
// lines on, never what is before a line, so older pages and searches read all
// it keeps and hold on to the lines asked for. Pure, but for the streams.
import { StringDecoder } from 'node:string_decoder';

/** The cursor of a page: the time of its oldest line. Any pod's lines before it are the older ones. */
export const POD_CURSOR = /^t=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{9}Z$/;

/** A longer line loses its end, as in the journal: an instance could print one without end. */
const MAX_LINE = 48 * 1024;
/** Lines of one very time are never split between pages, so a read needs a few more than asked. */
export const SPARE = 100;

export interface PodLine {
  /** UTC, always with nine decimals: sorts as text. */
  time: string;
  text: string;
}

const TIME =
  /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?(Z|[+-]\d\d:\d\d)$/;

/** Kubernetes's time, which may lack the last zeros and be in the node's own zone; null when it is none. */
function utc(time: string): string | null {
  const [, seconds, decimals = '', zone] = TIME.exec(time) ?? [];
  const at = Date.parse(`${seconds}${zone}`);
  if (Number.isNaN(at)) return null;
  return `${new Date(at).toISOString().slice(0, 19)}.${decimals.padEnd(9, '0')}Z`;
}

function lineOf(raw: string): PodLine | null {
  const space = raw.indexOf(' ');
  // Without a time, it is a message of Kubernetes's own.
  const time = space > 0 ? utc(raw.slice(0, space)) : null;
  if (time === null) return null;
  const text = raw.slice(space + 1);
  return {
    time,
    text: text.length > MAX_LINE ? `${text.slice(0, MAX_LINE)}…` : text,
  };
}

/** The lines of a container's output, as it comes. */
export async function* podLines(
  stream: AsyncIterable<Buffer>,
): AsyncGenerator<PodLine> {
  const decoder = new StringDecoder('utf8');
  // Room for the time before a line of MAX_LINE, and one more character: it was cut.
  const room = MAX_LINE + 64;
  let rest = '';
  for await (const chunk of stream) {
    const pieces = (rest + decoder.write(chunk)).split('\n');
    rest = (pieces.pop() as string).slice(0, room);
    for (const piece of pieces) {
      const line = lineOf(piece);
      if (line) yield line;
    }
  }
  const last = lineOf(rest);
  if (last) yield last;
}

/** As the journal's short-iso on a server, with the pod in place of the host: Odoo is process 1 there. */
export const shown = (pod: string, { time, text }: PodLine) =>
  `${time.slice(0, 19)}+00:00 ${pod} odoo[1]: ${text}`;

/**
 * Whether a line has the text searched for. Plain text, not a regular
 * expression: a person's pattern would run in this process, where one made
 * to take forever would stop all of Zillsh. In any case when it is all
 * lowercase, as journalctl does.
 */
export const matching = (search: string) => {
  const anyCase = search === search.toLowerCase();
  return ({ text }: PodLine) =>
    (anyCase ? text.toLowerCase() : text).includes(search);
};

/** Some of a log's lines, oldest first. Lines up to the time `floor` are left out; '' when none are. */
export interface Part {
  lines: PodLine[];
  floor: string;
}

/** The newest lines that `keep` takes, at most `count`, and at most `size` characters. */
export async function newestOf(
  lines: AsyncIterable<PodLine>,
  { count, size }: { count: number; size: number },
  keep: (line: PodLine) => boolean = () => true,
): Promise<Part> {
  const part: Part = { lines: [], floor: '' };
  let held = 0;
  for await (const line of lines) {
    if (!keep(line)) continue;
    part.lines.push(line);
    held += line.text.length;
    while (part.lines.length > count || held > size) {
      const gone = part.lines.shift() as PodLine;
      held -= gone.text.length;
      if (gone.time > part.floor) part.floor = gone.time;
    }
  }
  return part;
}

/**
 * The newest `asked` lines of several containers' parts, oldest first, and
 * the cursor for the lines before them: null when nothing older is left. A
 * few more than asked when the oldest ones have the very same time.
 */
export function pageOf(
  parts: Part[],
  asked: number,
): { lines: string[]; cursor: string | null } {
  // Below the highest floor, some container's lines are missing: all wait for the next page.
  const floor = parts.reduce((max, p) => (p.floor > max ? p.floor : max), '');
  const lines = parts
    .flatMap((part) => part.lines)
    .filter(({ time }) => time > floor)
    .sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
  let from = Math.max(0, lines.length - asked);
  while (from > 0 && lines[from - 1].time === lines[from].time) from--;
  const page = lines.slice(from);
  return {
    lines: page.map(({ text }) => text),
    cursor: page.length && (from > 0 || floor) ? `t=${page[0].time}` : null,
  };
}

/** Several containers' lines as one log, by time. */
export async function* merged(
  logs: AsyncGenerator<PodLine>[],
): AsyncGenerator<PodLine> {
  const next = async (log: AsyncGenerator<PodLine>) => {
    const { value, done } = await log.next();
    return done ? null : (value as PodLine);
  };
  const heads = await Promise.all(
    logs.map(async (log) => ({ log, line: await next(log) })),
  );
  for (;;) {
    let first: (typeof heads)[number] | undefined;
    for (const head of heads)
      if (head.line && (!first?.line || head.line.time < first.line.time))
        first = head;
    if (!first?.line) return;
    yield first.line;
    first.line = await next(first.log);
  }
}
