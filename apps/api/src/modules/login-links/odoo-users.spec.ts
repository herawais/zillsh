import {
  odooUsersCommand,
  parseOdooUsers,
  podUsersCommand,
  USERS_MAX,
  USERS_QUERY,
} from './odoo-users.js';

type Row = { login: string; name: string; share: boolean; admin: boolean };
const row = (login: string, name: string, share = false, admin = false) => ({
  login,
  name,
  share,
  admin,
});
/** What psql prints: base64 of the JSON's UTF-8, which Postgres's encode() wraps every 76 characters. */
const output = (rows: unknown) =>
  `${(
    Buffer.from(JSON.stringify(rows), 'utf8')
      .toString('base64')
      .match(/.{1,76}/g) ?? ['']
  ).join('\n')}\n`;
const parse = (rows: Row[]) => parseOdooUsers(output(rows));

describe('the Odoo user list', () => {
  it("runs one fixed psql command as the instance's own role", () => {
    expect(odooUsersCommand('k3x9m2pa')).toEqual([
      'sudo',
      '-n',
      '-u',
      'zill_k3x9m2pa',
      'psql',
      '-X',
      '-q',
      '-t',
      '-A',
      '-v',
      'ON_ERROR_STOP=1',
      '-d',
      'zill_k3x9m2pa',
      '-c',
      USERS_QUERY,
    ]);
    // In a pod, whose environment names the role and the database.
    expect(podUsersCommand).toEqual([
      'psql',
      '-X',
      '-q',
      '-t',
      '-A',
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      USERS_QUERY,
    ]);
    expect(() => odooUsersCommand("x'; drop")).toThrow('Not an instance id');
    // Active users only, never the system or public users, as JSON, capped.
    expect(USERS_QUERY).toContain('u.active AND u.id <> 1');
    expect(USERS_QUERY).toContain("d.name = 'public_user'");
    expect(USERS_QUERY).toContain("d.name = 'group_public'");
    expect(USERS_QUERY).toContain('json_agg');
    expect(USERS_QUERY).toContain(`n <= ${USERS_MAX + 1}`);
  });

  it('reads any name or login exactly: newlines, tabs, quotes, separators, non-ASCII', () => {
    const awkward = [
      row('admin', 'Mitchell Admin', false, true),
      row('o\'brien "x"@example.test', 'Line\nbreak\tand "quotes" \'too\''),
      row('a,b;c|d\te', 'Comma, semi; pipe | tab\there'),
      row('ünï@exämple.test', 'Zoë Ünïcode 李   \\ backslash'),
      row('{"login":"x"}', '[]'),
    ];
    expect(parse(awkward)?.users).toEqual([
      { login: 'admin', name: 'Mitchell Admin', kind: 'internal' },
      // Punctuation sorts before letters, as in any collation.
      { login: '{"login":"x"}', name: '[]', kind: 'internal' },
      {
        login: 'a,b;c|d\te',
        name: 'Comma, semi; pipe | tab\there',
        kind: 'internal',
      },
      {
        login: 'o\'brien "x"@example.test',
        name: 'Line\nbreak\tand "quotes" \'too\'',
        kind: 'internal',
      },
      {
        login: 'ünï@exämple.test',
        name: 'Zoë Ünïcode 李   \\ backslash',
        kind: 'internal',
      },
    ]);
  });

  it('lists admin first, then by name ignoring case, then by login; portal users marked', () => {
    const result = parse([
      row('zed@example.test', 'bob'),
      row('portal@example.test', 'Alice Portal', true),
      row('admin', 'Zz Administrator', false, true),
      row('amy@example.test', 'Bob'),
      row('carl@example.test', 'carl'),
    ]);
    expect(result).toEqual({
      users: [
        { login: 'admin', name: 'Zz Administrator', kind: 'internal' },
        { login: 'portal@example.test', name: 'Alice Portal', kind: 'portal' },
        { login: 'amy@example.test', name: 'Bob', kind: 'internal' },
        { login: 'zed@example.test', name: 'bob', kind: 'internal' },
        { login: 'carl@example.test', name: 'carl', kind: 'internal' },
      ],
      truncated: false,
    });
  });

  it('puts the user created as admin first when no user has the login admin', () => {
    expect(
      parse([
        row('amy@example.test', 'Amy'),
        row('boss@example.test', 'Zz Boss', false, true),
      ])?.users.map((u) => u.login),
    ).toEqual(['boss@example.test', 'amy@example.test']);
    // The login admin wins over the record, whoever holds it now.
    expect(
      parse([
        row('boss@example.test', 'Boss', false, true),
        row('admin', 'Someone else'),
      ])?.users.map((u) => u.login),
    ).toEqual(['admin', 'boss@example.test']);
    // Neither: by name.
    expect(
      parse([row('b', 'B'), row('a', 'A')])?.users.map((u) => u.login),
    ).toEqual(['a', 'b']);
  });

  it('keeps the first 1000 rows, as Postgres ordered them, and says it cut', () => {
    const rows = Array.from({ length: USERS_MAX + 1 }, (_, i) =>
      row(`user${String(i).padStart(4, '0')}`, `User ${i}`, i > 10),
    );
    const result = parse(rows);
    expect(result?.truncated).toBe(true);
    expect(result?.users).toHaveLength(USERS_MAX);
    expect(result?.users.map((u) => u.login)).not.toContain('user1000');
    expect(parse(rows.slice(0, USERS_MAX))?.truncated).toBe(false);
  });

  it('reads an empty database, and refuses output that is not the list', () => {
    expect(parseOdooUsers(`${Buffer.from('[]').toString('base64')}\n`)).toEqual(
      { users: [], truncated: false },
    );
    expect(parseOdooUsers('')).toBeNull();
    expect(parseOdooUsers('not base64 at all!')).toBeNull();
    expect(parseOdooUsers(output({ login: 'admin' }))).toBeNull();
    // Rows without a login are dropped, never listed as ''.
    expect(
      parseOdooUsers(
        output([
          { login: '', name: 'Empty', share: false },
          { name: 'No login' },
          null,
          row('admin', 'Admin'),
        ]),
      )?.users,
    ).toEqual([{ login: 'admin', name: 'Admin', kind: 'internal' }]);
  });
});
