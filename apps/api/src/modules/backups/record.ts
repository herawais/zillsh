// What a backup records of its instance, and what a new instance from it gets
// (decision 0015, points 9, 10 and 14). Shared by backing up, the new-instance
// preview and the creation. odoo.conf's text stays encrypted throughout: it is
// copied as stored, never decrypted here.
import type { EntityManager } from 'typeorm';
import {
  Instance,
  type OdooVersion,
  Repository,
  Update,
  type UpdateRepository,
} from '../instances/entities.js';
import { isHttpsUrl, repositoryName } from '../instances/git.js';
import { appliedVersions } from '../instances/settings-store.js';
import type { Backup, BackupRepository } from './entities.js';

const COMMIT = /^[0-9a-f]{40}$/;

/** What a backup keeps of its instance when it is queued. */
export interface InstanceRecord {
  odooVersion: OdooVersion;
  repositories: BackupRepository[];
  /** Its applied odoo.conf lines, encrypted as stored; null without any. */
  odooConf: string | null;
  /** Its applied requirements.txt; null without one. */
  requirements: string | null;
}

/**
 * The repositories of the instance's last successful update, in its order,
 * at the commits it deployed. One detached since is left out: its URL is gone.
 */
export function recordedRepositories(
  deployed: UpdateRepository[],
  attached: Repository[],
): BackupRepository[] {
  const byId = new Map(attached.map((r) => [r.id, r]));
  return deployed.flatMap((d) => {
    const r = byId.get(d.id);
    if (!r) return [];
    return [
      {
        id: r.id,
        name: repositoryName(r.url),
        url: r.url,
        kind: r.kind,
        branch: d.branch,
        commit: COMMIT.test(d.commit) ? d.commit : (r.deployedCommit ?? ''),
        submoduleKeyIds: r.submoduleKeyIds,
      },
    ];
  });
}

/** The record of an instance as it is now. */
export async function recordOf(
  manager: EntityManager,
  instance: Pick<Instance, 'id' | 'odooVersion' | 'currentUpdateId'>,
): Promise<InstanceRecord> {
  const current = instance.currentUpdateId
    ? await manager.findOneBy(Update, { id: instance.currentUpdateId })
    : null;
  const attached = await manager.findBy(Repository, {
    instanceId: instance.id,
  });
  const settings = await appliedVersions(manager, instance.id);
  return {
    odooVersion: instance.odooVersion,
    repositories: recordedRepositories(current?.repositories ?? [], attached),
    odooConf: settings.odoo_conf?.text || null,
    requirements: settings.requirements?.text || null,
  };
}

/** One recorded repository, and where a new instance gets it from. */
export interface PlannedRepository {
  recorded: BackupRepository;
  /**
   * A repository of the team with its key: the recorded one if it is still
   * attached, else another instance's of the same URL. Null for an HTTPS
   * one without either, which needs no key, and for a missing one.
   */
  source: Repository | null;
  /** Gone from the team, and over SSH: left out of the new instance. */
  missing: boolean;
}

/** Which recorded repositories a new instance gets, and from where. */
export function planRepositories(
  recorded: BackupRepository[],
  teamRepositories: Repository[],
): PlannedRepository[] {
  const byId = new Map(teamRepositories.map((r) => [r.id, r]));
  return recorded.map((r) => {
    const source =
      byId.get(r.id) ?? teamRepositories.find((t) => t.url === r.url) ?? null;
    return { recorded: r, source, missing: !source && !isHttpsUrl(r.url) };
  });
}

/** What a new instance from a backup gets. */
export interface BackupPlan {
  /** false: a backup from before decision 0015, filled from its instance as it is now, if it still exists. */
  recorded: boolean;
  /** Null: nothing says, and the request must name one. */
  odooVersion: OdooVersion | null;
  filestore: boolean;
  repositories: PlannedRepository[];
  odooConf: string | null;
  requirements: string | null;
}

/** The plan of a new instance from this backup of the team. */
export async function planOf(
  manager: EntityManager,
  backup: Backup,
): Promise<BackupPlan> {
  let record: Omit<InstanceRecord, 'odooVersion'> & {
    odooVersion: OdooVersion | null;
  };
  if (backup.repositories !== null) {
    const [stored] = (await manager.query(
      'SELECT odoo_conf FROM backups WHERE id = $1',
      [backup.id],
    )) as { odoo_conf: string | null }[];
    record = {
      odooVersion: backup.odooVersion,
      repositories: backup.repositories,
      odooConf: stored?.odoo_conf ?? null,
      requirements: backup.requirements,
    };
  } else {
    // Decision 0015, point 14: what its instance has now, if it still exists.
    const instance = backup.instanceId
      ? await manager.findOne(Instance, {
          where: { id: backup.instanceId, teamId: backup.teamId },
        })
      : null;
    record = instance
      ? await recordOf(manager, instance)
      : {
          odooVersion: null,
          repositories: [],
          odooConf: null,
          requirements: null,
        };
    record.odooVersion = backup.odooVersion ?? record.odooVersion;
  }
  const team = record.repositories.length
    ? await manager
        .createQueryBuilder(Repository, 'r')
        .innerJoin('r.instance', 'i')
        .where('i.teamId = :teamId', { teamId: backup.teamId })
        .andWhere('(r.id IN (:...ids) OR r.url IN (:...urls))', {
          ids: record.repositories.map((r) => r.id),
          urls: record.repositories.map((r) => r.url),
        })
        .orderBy('r.createdAt', 'ASC')
        .addOrderBy('r.id', 'ASC')
        .getMany()
    : [];
  return {
    recorded: backup.repositories !== null,
    odooVersion: record.odooVersion,
    filestore: backup.filestore,
    repositories: planRepositories(record.repositories, team),
    odooConf: record.odooConf,
    requirements: record.requirements,
  };
}
