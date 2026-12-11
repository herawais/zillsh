import {
  AdvertisementError,
  MAX_ADVERTISEMENT_BYTES,
  MAX_BRANCHES,
  RefAdvertisement,
} from './git-refs.js';

/** One pkt-line: its length in 4 hex digits, those included, then the line. */
const pkt = (line: string) =>
  `${(Buffer.byteLength(line) + 4).toString(16).padStart(4, '0')}${line}`;
const FLUSH = '0000';
const id = (c: string) => c.repeat(40);
const CAPS =
  'multi_ack side-band-64k symref=HEAD:refs/heads/main agent=git/2.43.0';

/** An advertisement as git-upload-pack sends it, with smart HTTP's service header when `http`. */
const advertisement = (refs: [string, string][], http = true, caps = CAPS) =>
  (http ? pkt('# service=git-upload-pack\n') + FLUSH : '') +
  refs
    .map(([oid, name], i) =>
      pkt(i ? `${oid} ${name}\n` : `${oid} ${name}\0${caps}\n`),
    )
    .join('') +
  FLUSH;

const parse = (text: string, http = true) => {
  const parser = new RefAdvertisement(http);
  expect(parser.push(Buffer.from(text))).toBe(true);
  return parser.listing();
};

const REFS: [string, string][] = [
  [id('a'), 'HEAD'],
  [id('b'), 'refs/heads/17.0'],
  [id('a'), 'refs/heads/main'],
  [id('c'), 'refs/heads/feature/login'],
  [id('d'), 'refs/pull/1/head'],
  [id('e'), 'refs/tags/v1'],
  [id('f'), 'refs/tags/v1^{}'],
];

describe('reading a ref advertisement', () => {
  it('lists refs/heads only, sorted, with the default branch from HEAD’s symref', () => {
    expect(parse(advertisement(REFS))).toEqual({
      branches: ['17.0', 'feature/login', 'main'],
      defaultBranch: 'main',
      truncated: false,
    });
  });

  it('reads the same over SSH, where no service line comes first', () => {
    expect(parse(advertisement(REFS, false), false)).toEqual({
      branches: ['17.0', 'feature/login', 'main'],
      defaultBranch: 'main',
      truncated: false,
    });
  });

  it('follows the symref, not the commit, when two branches share HEAD’s commit', () => {
    const refs: [string, string][] = [
      [id('a'), 'HEAD'],
      [id('a'), 'refs/heads/develop'],
      [id('a'), 'refs/heads/main'],
    ];
    const caps = 'symref=HEAD:refs/heads/main';
    expect(parse(advertisement(refs, true, caps)).defaultBranch).toBe('main');
    // Without the capability, the first branch at HEAD's commit.
    expect(parse(advertisement(refs, true, 'agent=old')).defaultBranch).toBe(
      'develop',
    );
  });

  it('takes input in pieces of any size', () => {
    const text = Buffer.from(advertisement(REFS));
    const parser = new RefAdvertisement(true);
    let done = false;
    for (let at = 0; at < text.length; at += 3)
      done = parser.push(text.subarray(at, at + 3));
    expect(done).toBe(true);
    expect(parser.listing().branches).toEqual([
      '17.0',
      'feature/login',
      'main',
    ]);
  });

  it('stops at the flush that ends the refs and ignores what follows', () => {
    const parser = new RefAdvertisement(true);
    expect(parser.push(Buffer.from(`${advertisement(REFS)}garbage`))).toBe(
      true,
    );
    expect(parser.listing().defaultBranch).toBe('main');
  });

  it('lists an empty repository as having no branches', () => {
    const empty =
      pkt('# service=git-upload-pack\n') +
      FLUSH +
      pkt(`${'0'.repeat(40)} capabilities^{}\0agent=git/2.43.0\n`) +
      FLUSH;
    expect(parse(empty)).toEqual({
      branches: [],
      defaultBranch: null,
      truncated: false,
    });
  });

  it('gives no default for a HEAD pointing to a branch without commits', () => {
    const refs: [string, string][] = [[id('b'), 'refs/heads/dev']];
    expect(parse(advertisement(refs)).defaultBranch).toBeNull();
  });

  it('reads SHA-256 object ids', () => {
    const refs: [string, string][] = [['a'.repeat(64), 'refs/heads/main']];
    expect(parse(advertisement(refs)).branches).toEqual(['main']);
  });

  it(`truncates to ${MAX_BRANCHES} branches and says so`, () => {
    const refs: [string, string][] = Array.from({ length: 600 }, (_, i) => [
      id('a'),
      `refs/heads/b${String(i).padStart(3, '0')}`,
    ]);
    const listing = parse(advertisement(refs));
    expect(listing.branches).toHaveLength(MAX_BRANCHES);
    expect(listing.branches[0]).toBe('b000');
    expect(listing.branches.at(-1)).toBe('b499');
    expect(listing.truncated).toBe(true);
    expect(parse(advertisement(refs.slice(0, 500))).truncated).toBe(false);
  });

  it('leaves out branch names Zillsh would refuse', () => {
    const refs: [string, string][] = [
      [id('a'), 'refs/heads/main'],
      [id('b'), 'refs/heads/{{x}}'],
      [id('c'), 'refs/heads/-rf'],
    ];
    expect(parse(advertisement(refs)).branches).toEqual(['main']);
  });

  it(`stops reading at ${MAX_ADVERTISEMENT_BYTES / 1024 / 1024} MiB, truncated only if the branches weren't all read`, () => {
    const head =
      pkt('# service=git-upload-pack\n') +
      FLUSH +
      pkt(`${id('a')} refs/heads/main\0${CAPS}\n`);
    const filler = (name: string) =>
      Buffer.from(
        Array.from({ length: 2000 }, (_, i) =>
          pkt(`${id('b')} ${name}${i % 10}\n`),
        ).join(''),
      );
    for (const [name, truncated] of [
      ['refs/heads/x', true],
      ['refs/pull/', false],
    ] as const) {
      const parser = new RefAdvertisement(true);
      let done = parser.push(Buffer.from(head));
      while (!done) done = parser.push(filler(name));
      expect(parser.listing().truncated).toBe(truncated);
      expect(parser.listing().branches).toContain('main');
    }
  });

  it('refuses a reply that is not an advertisement', () => {
    for (const reply of [
      '<!DOCTYPE html><html>',
      pkt('# service=git-receive-pack\n') + FLUSH,
      pkt('# service=git-upload-pack\n') + FLUSH + pkt('ERR access denied\n'),
      pkt('# service=git-upload-pack\n') + FLUSH + pkt('version 2\n'),
      pkt('# service=git-upload-pack\n') + FLUSH + pkt('not a ref\n'),
      pkt('# service=git-upload-pack\n') + FLUSH + '0002',
      pkt('# service=git-upload-pack\n') + FLUSH + 'zzzz',
      FLUSH,
    ])
      expect(() => new RefAdvertisement(true).push(Buffer.from(reply))).toThrow(
        AdvertisementError,
      );
  });

  it('has no listing before the refs ended', () => {
    const parser = new RefAdvertisement(true);
    expect(parser.push(Buffer.from(advertisement(REFS).slice(0, 60)))).toBe(
      false,
    );
    expect(() => parser.listing()).toThrow(AdvertisementError);
  });
});
