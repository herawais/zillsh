// Tests never touch the dev stack's data: they use their own Postgres
// database and Redis database, derived from the dev URLs.
export const TEST_DATABASE = 'zill_test';

// The fixed setup token that test apps accept, through ZILL_SETUP_TOKEN as in
// development (introduced by T-049). Send it with POST /setup.
export const SETUP_TOKEN = 'zill-test-setup-token';

export function withPath(
  url: string | undefined,
  path: string,
): string | undefined {
  if (!url) return undefined;
  const parsed = new URL(url);
  parsed.pathname = path;
  return parsed.toString();
}

export const testEnv = (env: NodeJS.ProcessEnv): Record<string, string> =>
  Object.fromEntries(
    Object.entries({
      DATABASE_URL: withPath(env.DATABASE_URL, `/${TEST_DATABASE}`),
      REDIS_URL: withPath(env.REDIS_URL, '/1'),
      // App instances started by tests process no jobs (introduced by T-011).
      ZILL_ENGINE_WORKERS: 'false',
      // Open event streams re-check membership every second (introduced by T-040).
      ACTIVITY_RECHECK_MS: '1000',
      ZILL_SETUP_TOKEN: SETUP_TOKEN,
    }).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
