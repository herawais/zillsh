// The engine's environment, validated once at startup.
// Variables are listed in this folder's AGENTS.md, section Configuration.
import { isAbsolute } from 'node:path';

export interface EngineConfig {
  redis: {
    host: string;
    port: number;
    username?: string;
    password?: string;
    db: number;
  };
  ansibleDir: string;
  playbookTimeoutMs: number;
}

/**
 * Whether this process runs job processors and the startup sweep. Off in
 * tests, so test processes never take each other's jobs. Read when the app
 * module is defined; loadEngineConfig() validates the value at startup.
 */
export const workersEnabled = (env: NodeJS.ProcessEnv = process.env) =>
  env.ZILL_ENGINE_WORKERS !== 'false';

export function loadEngineConfig(
  env: NodeJS.ProcessEnv = process.env,
): EngineConfig {
  const errors: string[] = [];

  // Never echo REDIS_URL: it may hold a password.
  let redis: EngineConfig['redis'] | undefined;
  if (!env.REDIS_URL) errors.push('REDIS_URL is required');
  else {
    const url = URL.canParse(env.REDIS_URL)
      ? new URL(env.REDIS_URL)
      : undefined;
    if (url?.protocol !== 'redis:')
      errors.push('REDIS_URL must be a redis:// URL');
    else
      redis = {
        host: url.hostname,
        port: Number(url.port || 6379),
        username: decodeURIComponent(url.username) || undefined,
        password: decodeURIComponent(url.password) || undefined,
        db: Number(url.pathname.slice(1) || 0),
      };
  }

  const ansibleDir = env.ZILL_ANSIBLE_DIR ?? '';
  if (!isAbsolute(ansibleDir))
    errors.push('ZILL_ANSIBLE_DIR must be an absolute path');

  const timeout = Number(env.ZILL_PLAYBOOK_TIMEOUT || 1800);
  if (!Number.isInteger(timeout) || timeout < 1)
    errors.push('ZILL_PLAYBOOK_TIMEOUT must be a whole number of seconds');

  const workers = env.ZILL_ENGINE_WORKERS;
  if (workers !== undefined && workers !== 'true' && workers !== 'false')
    errors.push('ZILL_ENGINE_WORKERS must be true or false');

  if (errors.length || !redis)
    throw new Error(`Invalid configuration: ${errors.join('; ')}`);
  return { redis, ansibleDir, playbookTimeoutMs: timeout * 1000 };
}
