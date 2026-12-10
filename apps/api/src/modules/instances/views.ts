// Entities as the API shows them, shared by the instances module, the team
// overview and the engine's activity messages. Plain objects, so larger DTOs
// can spread them.
import type { Run } from '../servers/entities.js';
import type { Team } from '../teams/entities.js';
import { currentStepOf } from './current-step.js';
import type {
  InstanceDto,
  RepositoryDto,
  UpdateDto,
  UpdateRepositoryDto,
} from './dto.js';
import type { Instance, OdooVersion, Repository, Update } from './entities.js';
import { repositoryName } from './git.js';
import { MEMORY_LIMIT, type Usage } from './usage.js';

/** A DTO's fields as a plain object, which larger DTOs can spread. */
export type Fields<T> = { [K in keyof T]: T[K] };

/** The Python each Odoo version runs on (open decision 19). */
export const PYTHON_VERSIONS: Record<OdooVersion, '3.10' | '3.12'> = {
  '16.0': '3.10',
  '17.0': '3.10',
  '18.0': '3.12',
  '19.0': '3.12',
};

export const instanceUrl = (hostname: string, tls: Team['tls']) =>
  `${tls === 'letsencrypt' ? 'https' : 'http'}://${hostname}`;

/** The host of a storage endpoint, for "where the last backup is stored". */
export function storageHost(endpoint: string | null | undefined) {
  if (!endpoint) return null;
  try {
    return new URL(endpoint).host;
  } catch {
    return null;
  }
}

export function toInstanceDto(
  instance: Pick<
    Instance,
    | 'id'
    | 'name'
    | 'status'
    | 'production'
    | 'serverId'
    | 'odooVersion'
    | 'domain'
    | 'hostname'
    | 'createdAt'
  >,
  serverName: string,
  tls: Team['tls'],
  usage: Usage | undefined,
  storage: string | null,
): Fields<InstanceDto> {
  return {
    id: instance.id,
    name: instance.name,
    status: instance.status,
    production: instance.production,
    edition: usage?.edition ?? 'community',
    serverId: instance.serverId,
    serverName,
    odooVersion: instance.odooVersion,
    domain: instance.domain,
    hostname: instance.hostname,
    url: instanceUrl(instance.hostname, tls),
    memoryUsed: usage?.memoryUsed ?? null,
    memoryLimit: MEMORY_LIMIT,
    cpuPercent: usage?.cpuPercent ?? null,
    lastBackup: usage?.lastBackupAt
      ? { at: usage.lastBackupAt, storage }
      : null,
    firstRepository: usage?.firstRepository ?? null,
    createdAt: instance.createdAt,
  };
}

export function toUpdateDto(update: Update, run: Run): Fields<UpdateDto> {
  return {
    id: update.id,
    instanceId: update.instanceId,
    trigger: update.trigger,
    upgrade: update.upgrade,
    database: update.database,
    copyFromId: update.copyFromId,
    repositories: update.repositories as UpdateRepositoryDto[],
    duplicates: update.duplicates,
    skippedUpgrades: update.skippedUpgrades,
    status: run.status,
    runId: run.id,
    createdAt: update.createdAt,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    currentStep: run.status === 'running' ? currentStepOf(run.log) : null,
  };
}

/** `webhookSecret` is the decrypted secret for owners and admins, null for developers. */
export function toRepositoryDto(
  repository: Repository,
  webhookUrl: string,
  webhookSecret: string | null,
): Fields<RepositoryDto> {
  return {
    id: repository.id,
    instanceId: repository.instanceId,
    position: repository.position,
    kind: repository.kind,
    url: repository.url,
    name: repositoryName(repository.url),
    branch: repository.branch,
    deployKey: repository.deployPublicKey,
    webhookUrl,
    webhookSecret,
    updateOnPush: repository.updateOnPush,
    deployedCommit: repository.deployedCommit,
    deployedMessage: repository.deployedMessage,
    deployedAt: repository.deployedAt,
    target: repository.target,
    requirements: repository.requirements,
    createdAt: repository.createdAt,
  };
}

/** How activity names an update: "Creation of shop", "Copy of shop into staging", "Update of shop". */
export function updateSubject(
  update: Pick<Update, 'database'>,
  instanceName: string,
  sourceName?: string | null,
) {
  if (update.database === 'create') return `Creation of ${instanceName}`;
  if (update.database === 'copy')
    return `Copy of ${sourceName ?? 'another instance'} into ${instanceName}`;
  return `Update of ${instanceName}`;
}

export const instanceLink = (teamId: string, instanceId: string) =>
  `/teams/${teamId}/instances/${instanceId}`;

export const updateLink = (
  teamId: string,
  instanceId: string,
  updateId: string,
) => `${instanceLink(teamId, instanceId)}/updates/${updateId}`;
