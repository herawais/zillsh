// Entities as the API shows them, shared by the instances module, the team
// overview and the engine's activity messages. Plain objects, so larger DTOs
// can spread them.
import type { Run, Server, ServerKind } from '../servers/entities.js';
import { supportsOf } from '../servers/not-a-cluster.js';
import type { Team } from '../teams/entities.js';
import { currentStepOf } from './current-step.js';
import type {
  DomainDto,
  InstanceDto,
  RepositoryDto,
  UpdateDto,
  UpdateRepositoryDto,
} from './dto.js';
import type {
  CertificateState,
  Domain,
  Instance,
  OdooVersion,
  Repository,
  Update,
} from './entities.js';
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

/**
 * The main domain's URL: https once it has its certificate, on a server with
 * Let's Encrypt on. Until then the site serves it over HTTP (T-083).
 */
export const instanceUrl = (
  hostname: string,
  kind: ServerKind,
  tls: Team['tls'],
  mainCertificate: CertificateState | null | undefined,
) =>
  `${(kind === 'cluster' || tls === 'letsencrypt') && mainCertificate === 'issued' ? 'https' : 'http'}://${hostname}`;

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
  server: Pick<Server, 'name' | 'kind' | 'facts'>,
  tls: Team['tls'],
  usage: Usage | undefined,
): Fields<InstanceDto> {
  return {
    id: instance.id,
    name: instance.name,
    status: instance.status,
    production: instance.production,
    edition: usage?.edition ?? 'community',
    serverId: instance.serverId,
    serverName: server.name,
    odooVersion: instance.odooVersion,
    domain: instance.domain,
    hostname: instance.hostname,
    url: instanceUrl(
      instance.hostname,
      server.kind,
      tls,
      usage?.mainCertificate,
    ),
    memoryUsed: usage?.memoryUsed ?? null,
    memoryLimit: MEMORY_LIMIT,
    cpuPercent: usage?.cpuPercent ?? null,
    lastBackup: usage?.lastBackup ?? null,
    firstRepository: usage?.firstRepository ?? null,
    supports: supportsOf(server),
    metricsAvailable: server.facts?.metrics !== false,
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
    backupId: update.backupId,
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
    submoduleKeyIds: repository.submoduleKeyIds,
    deployedCommit: repository.deployedCommit,
    deployedMessage: repository.deployedMessage,
    deployedAt: repository.deployedAt,
    target: repository.target,
    requirements: repository.requirements,
    createdAt: repository.createdAt,
  };
}

export function toDomainDto(domain: Domain): Fields<DomainDto> {
  return {
    id: domain.id,
    instanceId: domain.instanceId,
    name: domain.name,
    main: domain.main,
    redirect: domain.redirect,
    certificate: domain.certificate,
    certificateExpiresAt: domain.certificateExpiresAt,
    certificateError: domain.certificateError,
    certificateChallenge: domain.certificateChallenge,
    // Checks stored before M21 have neither field.
    check: domain.check && {
      ...domain.check,
      proxied: domain.check.proxied ?? false,
      hint: domain.check.hint ?? null,
    },
    checkedAt: domain.checkedAt,
    createdAt: domain.createdAt,
  };
}

/**
 * How activity names an update: "Creation of shop", "Creation of shop-copy
 * from a backup of shop", "Copy of shop into staging", "Update of shop".
 * `sourceName` is a copy's source, or a restored backup's instance.
 */
export function updateSubject(
  update: Pick<Update, 'database'>,
  instanceName: string,
  sourceName?: string | null,
) {
  if (update.database === 'create') return `Creation of ${instanceName}`;
  if (update.database === 'restore')
    return `Creation of ${instanceName} from a backup${sourceName ? ` of ${sourceName}` : ''}`;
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
