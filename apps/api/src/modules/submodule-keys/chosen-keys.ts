import { type EntityManager, In } from 'typeorm';
import type { Repository } from '../instances/entities.js';
import type { SecretBox } from '../secrets/secret-box.js';
import { SubmoduleKey } from './entities.js';

/**
 * Which of these ids are the team's keys, in their order, each once. Locked
 * until the transaction ends, so that none is deleted before the choice is stored.
 */
export async function teamKeyIds(
  manager: EntityManager,
  teamId: string,
  ids: string[],
): Promise<string[]> {
  if (!ids.length) return [];
  const keys = await manager.find(SubmoduleKey, {
    where: { teamId, id: In(ids) },
    select: { id: true },
    lock: { mode: 'for_key_share' },
  });
  const known = new Set(keys.map(({ id }) => id));
  return [...new Set(ids)].filter((id) => known.has(id));
}

/** `submodule_keys` of a repository in `zill_repositories` (playbook-contract.md). Secret. */
export type SubmoduleKeyVars = { url: string; deploy_key: string }[];

/**
 * The keys each repository chose, decrypted, for one run: only these ever
 * leave the database (decision 0018, point 2). By repository id.
 */
export async function chosenKeys(
  manager: EntityManager,
  secrets: SecretBox,
  teamId: string,
  repositories: Pick<Repository, 'id' | 'submoduleKeyIds'>[],
): Promise<Map<string, SubmoduleKeyVars>> {
  const ids = [...new Set(repositories.flatMap((r) => r.submoduleKeyIds))];
  const keys = ids.length
    ? await manager.findBy(SubmoduleKey, { teamId, id: In(ids) })
    : [];
  return new Map(
    repositories.map((r) => [
      r.id,
      keys
        .filter(({ id }) => r.submoduleKeyIds.includes(id))
        .map(({ url, privateKey }) => ({
          url,
          deploy_key: secrets.decrypt(privateKey),
        })),
    ]),
  );
}
