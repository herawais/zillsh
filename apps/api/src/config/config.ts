// The api's environment, validated once at startup.
// The engine reads its own variables in src/engine/engine.config.ts.
import { isIP } from 'node:net';
import { HOST as HOST_NAME } from '../engine/ssh/rules.js';

export interface ApiConfig {
  port: number;
  /** The address the API listens on (HOST). Unset: every interface, as Node listens by default. */
  host?: string;
  databaseUrl: string;
  /** NODE_ENV is production: production-only checks apply, such as webhook delivery's. */
  production: boolean;
  /** Session cookies get the Secure flag when ZILL_PUBLIC_URL is https://. */
  secureCookies: boolean;
  /** 32 bytes that encrypt stored secrets (ZILL_SECRET_KEY, base64). */
  secretKey: Buffer;
  /** How people and git providers reach Zillsh, without a trailing slash. */
  publicUrl: string;
  /** How the API reaches the machine it runs on, "This server" (ZILL_THIS_SERVER_HOST). */
  thisServerHost: string;
  /** How often an open event stream re-checks its user's membership. */
  activityRecheckMs: number;
  /** Development and tests only: a setup token that never expires (ZILL_SETUP_TOKEN). */
  setupToken?: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const errors: string[] = [];

  // Never echo the value: it holds the database password.
  const databaseUrl = env.DATABASE_URL ?? '';
  if (!databaseUrl) errors.push('DATABASE_URL is required');
  else if (!/^postgres(ql)?:\/\//.test(databaseUrl))
    errors.push('DATABASE_URL must be a postgres:// URL');

  const port = Number(env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    errors.push('PORT must be a number from 1 to 65535');

  // Unset, the API listens on every interface, as it always has in Docker.
  // A native install sets 127.0.0.1: only the dashboard beside it reaches it.
  const host = env.HOST || undefined;
  if (host && !isIP(host))
    errors.push('HOST must be an IP address, such as 127.0.0.1');

  // Never echo the value: it encrypts every stored secret.
  const secretKey = Buffer.from(env.ZILL_SECRET_KEY ?? '', 'base64');
  if (!env.ZILL_SECRET_KEY) errors.push('ZILL_SECRET_KEY is required');
  else if (secretKey.length !== 32)
    errors.push('ZILL_SECRET_KEY must be 32 bytes, base64-encoded');

  const publicUrl = (env.ZILL_PUBLIC_URL ?? '').replace(/\/+$/, '');
  if (!publicUrl) errors.push('ZILL_PUBLIC_URL is required');
  else if (!/^https?:\/\/[^\s/]+(\/[^\s]*)?$/.test(publicUrl))
    errors.push('ZILL_PUBLIC_URL must be an http:// or https:// URL');

  // The address a server added as "This server" gets. Docker mode reaches the
  // host through compose.prod.yml's extra_hosts; a native install sets 127.0.0.1.
  // The same rule as a server's host: the engine refuses anything else.
  const thisServerHost = env.ZILL_THIS_SERVER_HOST ?? 'host.docker.internal';
  if (thisServerHost.length > 253 || !HOST_NAME.test(thisServerHost))
    errors.push('ZILL_THIS_SERVER_HOST must be a host name or IP address');

  const activityRecheckMs = Number(env.ACTIVITY_RECHECK_MS || 60_000);
  if (!Number.isInteger(activityRecheckMs) || activityRecheckMs < 100)
    errors.push(
      'ACTIVITY_RECHECK_MS must be a whole number of milliseconds, at least 100',
    );

  const production = env.NODE_ENV === 'production';
  // Never echo the value: it creates the first account.
  const setupToken = env.ZILL_SETUP_TOKEN || undefined;
  if (setupToken && production)
    errors.push('ZILL_SETUP_TOKEN must not be set when NODE_ENV is production');

  if (errors.length)
    throw new Error(`Invalid configuration: ${errors.join('; ')}`);
  return {
    port,
    host,
    databaseUrl,
    production,
    secureCookies: publicUrl.startsWith('https://'),
    secretKey,
    publicUrl,
    thisServerHost,
    activityRecheckMs,
    setupToken,
  };
}
