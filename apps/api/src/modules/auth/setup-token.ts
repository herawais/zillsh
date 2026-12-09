// The one-time token that creates the first account (decision 0002). Shared by
// AuthService and `node dist/cli.js setup-token`, which the installer runs.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { type DataSource, type EntityManager, MoreThan } from 'typeorm';
import { User } from '../users/user.entity.js';
import { SetupToken } from './setup-token.entity.js';

export const SETUP_TOKEN_TTL_MS = 24 * 60 * 60_000;

// Any fixed number: serialises setups and new tokens, so only one first user
// is created and only the newest token works.
const SETUP_LOCK = 72_430_001;

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

/** Takes the setup lock until the transaction ends; true while no account exists. */
export async function lockSetup(manager: EntityManager): Promise<boolean> {
  await manager.query('SELECT pg_advisory_xact_lock($1)', [SETUP_LOCK]);
  return (await manager.count(User)) === 0;
}

/** A new token that voids every other one, or null once an account exists. */
export function createSetupToken(
  dataSource: DataSource,
): Promise<string | null> {
  return dataSource.transaction(async (manager) => {
    if (!(await lockSetup(manager))) return null;
    await deleteSetupTokens(manager);
    const token = randomBytes(32).toString('base64url');
    await manager.insert(SetupToken, {
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + SETUP_TOKEN_TTL_MS),
    });
    return token;
  });
}

/**
 * True for a stored, unexpired token. Also true for `fixed`, ZILL_SETUP_TOKEN's
 * value in development and tests, compared in constant time.
 */
export async function setupTokenValid(
  manager: EntityManager,
  token: string | undefined,
  fixed: string | undefined,
): Promise<boolean> {
  if (!token) return false;
  if (fixed && sameSecret(token, fixed)) return true;
  return manager.existsBy(SetupToken, {
    tokenHash: sha256(token),
    expiresAt: MoreThan(new Date()),
  });
}

export async function deleteSetupTokens(manager: EntityManager) {
  await manager.createQueryBuilder().delete().from(SetupToken).execute();
}

// Compares digests, so the time taken depends on neither value nor length.
const sameSecret = (a: string, b: string) =>
  timingSafeEqual(
    createHash('sha256').update(a).digest(),
    createHash('sha256').update(b).digest(),
  );
