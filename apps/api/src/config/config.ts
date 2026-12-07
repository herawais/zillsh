// The api's environment, validated once at startup.
// The engine reads its own variables in src/engine/engine.config.ts.

export interface ApiConfig {
  port: number;
  databaseUrl: string;
  /** Session cookies get the Secure flag in production. */
  secureCookies: boolean;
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

  if (errors.length)
    throw new Error(`Invalid configuration: ${errors.join('; ')}`);
  return { port, databaseUrl, secureCookies: env.NODE_ENV === 'production' };
}
