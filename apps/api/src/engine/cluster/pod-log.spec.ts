import {
  matching,
  merged,
  newestOf,
  pageOf,
  type Part,
  POD_CURSOR,
  type PodLine,
  podLines,
  shown,
  SPARE,
} from './pod-log.js';

/** `n` nanoseconds after 10:00:00. */
const at = (n: number) => `2026-12-24T10:00:00.${String(n).padStart(9, '0')}Z`;
const line = (n: number, text = `line ${n}`): PodLine => ({
  time: at(n),
  text,
});
async function* from<T>(items: T[]) {
  for (const item of items) yield await Promise.resolve(item);
}
const read = async (chunks: (string | Buffer)[]) => {
  const lines: PodLine[] = [];
  for await (const one of podLines(from(chunks.map((c) => Buffer.from(c)))))
    lines.push(one);
  return lines;
};

describe("the lines of a container's output", () => {
  it('are whole however they arrive, with their times in UTC', async () => {
    const text = Buffer.from(
      `${at(1)} café\n2026-12-24T10:00:00.12Z two  spaces\n2026-12-24T15:30:01+05:30 elsewhere\n2026-12-24T10:00:02Z the last`,
    );
    const expected = [
      { time: at(1), text: 'café' },
      { time: at(120_000_000), text: 'two  spaces' },
      { time: '2026-12-24T10:00:01.000000000Z', text: 'elsewhere' },
      { time: '2026-12-24T10:00:02.000000000Z', text: 'the last' },
    ];
    expect(await read([text])).toEqual(expected);
    // One byte at a time: a letter of two bytes is cut too.
    expect(await read([...text].map((byte) => Buffer.of(byte)))).toEqual(
      expected,
    );
  });

  it('leave out what has no time: a message of Kubernetes itself', async () => {
    expect(
      await read(['unable to retrieve container logs for containerd://1\n']),
    ).toEqual([]);
    expect(await read(['2026-99-99T10:00:00Z no such day\n'])).toEqual([]);
  });

  it('lose the end of a line without end, and keep the next', async () => {
    const lines = await read([
      `${at(1)} `,
      ...Array.from({ length: 50 }, () => 'x'.repeat(64 * 1024)),
      `\n${at(2)} next\n`,
    ]);
    expect(lines).toHaveLength(2);
    expect(lines[0].text).toHaveLength(48 * 1024 + 1);
    expect(lines[1]).toEqual(line(2, 'next'));
  });

  it('are shown as a server shows them', () => {
    expect(shown('zill-k3x9m2pa-odoo-1', line(5, 'hello'))).toBe(
      '2026-12-24T10:00:00+00:00 zill-k3x9m2pa-odoo-1 odoo[1]: hello',
    );
  });
});

describe('a search', () => {
  it('is plain text, in any case when it is lowercase', () => {
    expect(matching('error')(line(1, 'An ERROR'))).toBe(true);
    expect(matching('Error')(line(1, 'An ERROR'))).toBe(false);
    expect(matching('a.c')(line(1, 'abc'))).toBe(false);
    expect(matching('(')(line(1, 'f(x)'))).toBe(true);
  });

  it('takes no longer for a pattern made to take forever', () => {
    const text = 'a'.repeat(48 * 1024);
    const started = performance.now();
    expect(matching('(a+)+$')(line(1, `${text}!`))).toBe(false);
    expect(performance.now() - started).toBeLessThan(200);
  });
});

describe('the pages of a log', () => {
  /** Reads every page as InstancePods does, newest first; its lines, oldest first. */
  const pages = async (containers: PodLine[][], asked: number) => {
    const found: string[][] = [];
    let before: string | undefined;
    do {
      const until = before?.slice(2);
      const parts = await Promise.all(
        containers.map((lines) =>
          newestOf(
            from(lines),
            { count: asked + SPARE, size: 1e6 },
            ({ time }) => !until || time < until,
          ),
        ),
      );
      const page = pageOf(parts, asked);
      found.unshift(page.lines);
      if (page.cursor) expect(page.cursor).toMatch(POD_CURSOR);
      before = page.cursor ?? undefined;
    } while (before);
    return found;
  };

  it('have no line twice and none missing, across pods', async () => {
    const all = Array.from({ length: 1000 }, (_, n) => line(n));
    const containers = [
      all.filter((_, n) => n % 3 === 0),
      all.filter((_, n) => n % 3 !== 0),
    ];
    const found = await pages(containers, 70);
    expect(found.flat()).toEqual(all.map(({ text }) => text));
    expect(found.slice(1).every((page) => page.length === 70)).toBe(true);
  });

  it('never split the lines of one very time', async () => {
    const all = Array.from({ length: 60 }, (_, n) =>
      line(Math.floor(n / 4), `line ${n}`),
    );
    const found = await pages([all.slice(0, 31), all.slice(31)], 10);
    expect(found.flat().sort()).toEqual(all.map(({ text }) => text).sort());
  });

  it('are smaller when the lines are long, and still lead to the rest', async () => {
    const lines = Array.from({ length: 10 }, (_, n) =>
      line(n, 'x'.repeat(100)),
    );
    const part = await newestOf(from(lines), { count: 500, size: 350 });
    expect(part.lines).toHaveLength(3);
    expect(pageOf([part], 400).cursor).toBe(`t=${at(7)}`);
  });

  it('wait for the container whose lines are missing', () => {
    const cut: Part = { lines: [line(8), line(9)], floor: at(7) };
    const whole: Part = { lines: [line(1), line(8, 'other')], floor: '' };
    expect(pageOf([cut, whole], 200)).toEqual({
      lines: ['line 8', 'other', 'line 9'],
      cursor: `t=${at(8)}`,
    });
  });

  it('end where nothing older is left', () => {
    const all: Part = { lines: [line(1), line(2)], floor: '' };
    expect(pageOf([all], 2).cursor).toBeNull();
    expect(pageOf([all], 1)).toEqual({
      lines: ['line 2'],
      cursor: `t=${at(2)}`,
    });
    expect(pageOf([], 200)).toEqual({ lines: [], cursor: null });
  });

  it('take a cursor of their own form alone', () => {
    for (const other of [
      't=2026-12-24',
      `t=${at(1)};`,
      `t=${at(1)}\n`,
      at(1),
      's=01a4cf9efcf54d1fa0dd934aec725335;i=ffb',
    ])
      expect(POD_CURSOR.test(other)).toBe(false);
  });
});

it('one log of several, by time', async () => {
  const lines: string[] = [];
  for await (const { text } of merged([
    from([line(1), line(4)]),
    from([]),
    from([line(2), line(3), line(5)]),
  ]))
    lines.push(text);
  expect(lines).toEqual([1, 2, 3, 4, 5].map((n) => `line ${n}`));
});
