import { execFileSync, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import pg from 'pg';
import { databaseOptions } from './config/database.js';

// `node dist/cli.js migrate`, as a native install's systemd unit runs it before
// the API starts, against a database of its own that starts empty.
const DATABASE = 'zill_test_migrate';
const apiDir = join(import.meta.dirname, '..');

const urlOf = (database: string) => {
  const url = new URL(process.env.DATABASE_URL as string);
  url.pathname = `/${database}`;
  return url.toString();
};
async function query<T>(database: string, sql: string): Promise<T[]> {
  const client = new pg.Client({ connectionString: urlOf(database) });
  await client.connect();
  try {
    return (await client.query(sql)).rows as T[];
  } finally {
    await client.end();
  }
}
const migrate = (env: Record<string, string> = {}) =>
  spawnSync(process.execPath, ['dist/cli.js', 'migrate'], {
    cwd: apiDir,
    env: { ...process.env, DATABASE_URL: urlOf(DATABASE), ...env },
    encoding: 'utf8',
  });
// Every migration the app knows, in order.
const names = (
  databaseOptions(urlOf(DATABASE)).migrations as { name: string }[]
).map((migration) => migration.name);

describe('node dist/cli.js migrate', () => {
  beforeAll(async () => {
    // Builds dist/ as `pnpm build` does, so the command runs as a unit runs it.
    execFileSync(
      join(apiDir, 'node_modules/.bin/tsc'),
      ['-p', 'tsconfig.build.json'],
      { cwd: apiDir },
    );
    await query('postgres', `DROP DATABASE IF EXISTS ${DATABASE} WITH (FORCE)`);
    await query('postgres', `CREATE DATABASE ${DATABASE}`);
  }, 120_000);

  afterAll(async () => {
    await query('postgres', `DROP DATABASE IF EXISTS ${DATABASE} WITH (FORCE)`);
  });

  it('refuses a bad setting before it touches the database, naming the variable', async () => {
    const result = migrate({ ZILL_THIS_SERVER_HOST: '' });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe(
      'Invalid configuration: ZILL_THIS_SERVER_HOST must be a host name or IP address\n',
    );
    expect(
      await query(DATABASE, `SELECT to_regclass('migrations') AS found`),
    ).toEqual([{ found: null }]);
  });

  it('applies every migration to an empty database, one line each', async () => {
    expect(names.length).toBeGreaterThan(10);
    const result = migrate();
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(
      names.map((name) => `Applied ${name}\n`).join(''),
    );

    const applied = await query<{ name: string }>(
      DATABASE,
      'SELECT name FROM migrations ORDER BY id',
    );
    expect(applied.map((row) => row.name)).toEqual(names);
    // The schema is there: the tables the app reads first.
    const tables = await query<{ found: string | null }>(
      DATABASE,
      `SELECT to_regclass(t) AS found FROM unnest(ARRAY['users', 'teams', 'servers', 'instances']) AS t`,
    );
    expect(tables.map((row) => row.found)).toEqual([
      'users',
      'teams',
      'servers',
      'instances',
    ]);
  });

  it('then finds nothing to apply, and changes nothing', async () => {
    const result = migrate();
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('No pending migrations\n');
    const [{ count }] = await query<{ count: string }>(
      DATABASE,
      'SELECT count(*) FROM migrations',
    );
    expect(Number(count)).toBe(names.length);
  });
});
