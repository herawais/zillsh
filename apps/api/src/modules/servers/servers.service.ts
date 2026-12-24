import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { DataSource, type EntityManager, ILike, In, Repository } from 'typeorm';
import {
  contains,
  type Page,
  type PageQuery,
  paging,
} from '../../common/pagination.js';
import { ENGINE_QUEUE } from '../../engine/engine.module.js';
import {
  CLUSTER_CHECK,
  type ClusterCheckJob,
  SERVER_BOOTSTRAP,
  SERVER_CREATE,
  type ServerBootstrapJob,
  type ServerCreateJob,
} from '../../engine/jobs.js';
import {
  fingerprint,
  HostKeyScanError,
  SshTools,
} from '../../engine/ssh/ssh-tools.js';
import { ActivityService } from '../activity/activity.service.js';
import {
  PROVIDER_NAMES,
  ProviderError,
} from '../integrations/cloud-provider.js';
import {
  IntegrationsService,
  unprocessable,
} from '../integrations/integrations.service.js';
import { SecretBox } from '../secrets/secret-box.js';
import type {
  CreateServerDto,
  EditServerDto,
  FactsDto,
  NewServerDto,
  RemovedServerDto,
  RunDto,
  RunSummaryDto,
  ScannedHostKeyDto,
  ServerDto,
  ServersQuery,
  ServerSummaryDto,
} from './dto.js';
import {
  ACTIVE_RUN,
  CLUSTER_CHECK_RUN,
  Run,
  SERVER_CREATE_RUN,
  Server,
} from './entities.js';
import { refuseCluster } from './not-a-cluster.js';
import { planServerEdit } from './server-edit.js';

const text = (value: unknown) =>
  typeof value === 'string' ? value : undefined;

const LOCKS = ['ok', 'slow', 'failed'] as const;

const toFacts = (raw: Record<string, unknown> | null): FactsDto | null =>
  raw && {
    ubuntuVersion: text(raw.ubuntu_version),
    postgresVersion: text(raw.postgres_version),
    nginxVersion: text(raw.nginx_version),
    uvVersion: text(raw.uv_version),
    pythonVersions: Array.isArray(raw.python_versions)
      ? raw.python_versions.filter((v): v is string => typeof v === 'string')
      : undefined,
    wkhtmltopdfVersion: text(raw.wkhtmltopdf_version),
    kubernetesVersion: text(raw.kubernetes_version),
    cloudnativepgVersion: text(raw.cloudnativepg_version),
    fileLocks: LOCKS.find((lock) => lock === raw.lock),
  };

// Plain objects, not DTO instances, so they can be spread into larger ones.
const toSummary = (s: Server) => ({
  id: s.id,
  name: s.name,
  kind: s.kind,
  host: s.host,
  // The column's default says nothing about a cluster.
  port: s.kind === 'cluster' ? null : s.port,
  user: s.sshUser,
  status: s.status,
  provider: s.provider,
  providerId: s.providerId,
  region: s.region,
  size: s.size,
  createdAt: s.createdAt,
});

const toRunSummary = (r: Run) => ({
  id: r.id,
  playbook: r.playbook,
  status: r.status,
  createdAt: r.createdAt,
  startedAt: r.startedAt,
  finishedAt: r.finishedAt,
});

@Injectable()
export class ServersService {
  private readonly logger = new Logger(ServersService.name);

  constructor(
    @InjectRepository(Server) private readonly servers: Repository<Server>,
    @InjectRepository(Run) private readonly runs: Repository<Run>,
    @InjectQueue(ENGINE_QUEUE) private readonly queue: Queue,
    private readonly dataSource: DataSource,
    private readonly secrets: SecretBox,
    private readonly ssh: SshTools,
    private readonly activity: ActivityService,
    private readonly integrations: IntegrationsService,
  ) {}

  /** By name; `q` searches the name and the host. The status filter applies before counting. */
  async list(
    teamId: string,
    query: ServersQuery,
  ): Promise<Page<ServerSummaryDto>> {
    const where = { teamId, ...(query.status ? { status: query.status } : {}) };
    const like = query.q ? ILike(contains(query.q)) : undefined;
    const [rows, total] = await this.servers.findAndCount({
      where: like
        ? [
            { ...where, name: like },
            { ...where, host: like },
          ]
        : where,
      order: { name: 'ASC', id: 'ASC' },
      ...paging(query),
    });
    return { rows: rows.map(toSummary), total };
  }

  async create(teamId: string, input: NewServerDto): Promise<ServerDto> {
    const { privateKey, publicKey } = await this.ssh.generateKeyPair();
    const server = await this.servers.save(
      this.servers.create({
        teamId,
        name: input.name.trim(),
        host: input.host,
        port: input.port ?? 22,
        sshUser: input.user,
        privateKey: this.secrets.encrypt(privateKey),
        publicKey,
      }),
    );
    return this.toDto(server, null);
  }

  /**
   * Creates a server at a provider (M23). The provider is asked whether it
   * has the region and the size first. Zillsh makes the server's key pair and
   * an ed25519 host key pair: the host key is trusted from the start, its
   * private half kept encrypted until the machine is created with it. The
   * server is `creating`, with a host only once its machine has an address,
   * and a queued server.create job does the rest, then queues the bootstrap.
   */
  async createAtProvider(
    teamId: string,
    userId: string,
    input: CreateServerDto,
  ): Promise<ServerDto> {
    const name = PROVIDER_NAMES[input.provider];
    const { provider, token } = await this.integrations
      .provider(teamId, input.provider)
      .catch((error: unknown) => {
        if (error instanceof NotFoundException)
          throw new ConflictException(
            `Connect ${name} first, in Settings → Integrations`,
          );
        throw error;
      });
    try {
      if (!(await provider.regions(token)).some((r) => r.name === input.region))
        throw new UnprocessableEntityException(
          `${name} has no region ${input.region}`,
        );
      if (
        !(await provider.sizes(token, input.region)).some(
          (s) => s.name === input.size,
        )
      )
        throw new UnprocessableEntityException(
          `${name} has no size ${input.size} with at least 2 GB of memory in ${input.region}`,
        );
    } catch (error) {
      unprocessable(error);
    }
    if (
      await this.servers
        .createQueryBuilder('s')
        .where('s.team_id = :teamId', { teamId })
        .andWhere('lower(s.name) = lower(:name)', { name: input.name })
        .getExists()
    )
      throw new ConflictException(
        `This team already has a server named ${input.name}`,
      );

    const login = await this.ssh.generateKeyPair();
    const host = await this.ssh.generateKeyPair();
    const { server, run } = await this.dataSource.transaction(
      async (manager) => {
        const server = await manager.save(
          manager.create(Server, {
            teamId,
            name: input.name,
            host: '',
            port: 22,
            // Hetzner's and DigitalOcean's Ubuntu log in as root.
            sshUser: 'root',
            privateKey: this.secrets.encrypt(login.privateKey),
            publicKey: login.publicKey,
            hostKey: host.publicKey.split(' ').slice(0, 2).join(' '),
            hostPrivateKey: this.secrets.encrypt(host.privateKey),
            status: 'creating',
            provider: input.provider,
            region: input.region,
            size: input.size,
          }),
        );
        return {
          server,
          run: await this.newCreateRun(manager, server, userId),
        };
      },
    );
    await this.queueCreate(server, run, userId);
    return this.get(teamId, server.id);
  }

  async get(teamId: string, serverId: string): Promise<ServerDto> {
    const server = await this.find(teamId, serverId);
    const latest = await this.runs.findOne({
      where: { serverId },
      order: { createdAt: 'DESC' },
    });
    return this.toDto(server, latest);
  }

  /**
   * Changes the name or the connection, owners and admins only, never during
   * a run. A new host, port or user forgets the trusted host key and makes
   * the server `new`: until it is scanned, confirmed and bootstrapped again,
   * nothing runs on it. Activity names the changed fields, never their values.
   */
  async edit(
    teamId: string,
    serverId: string,
    input: EditServerDto,
    userId: string,
  ): Promise<ServerDto> {
    const edit = await this.dataSource.transaction(async (manager) => {
      const server = await manager.findOne(Server, {
        where: { id: serverId, teamId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!server) throw new NotFoundException('Server not found');
      const busy = await manager.existsBy(Run, {
        serverId,
        status: In(ACTIVE_RUN),
      });
      const edit = planServerEdit(server, input, busy);
      // Its creation names the machine and connects with what is recorded.
      if (server.provider && !(await this.created(manager, serverId)))
        throw new ConflictException(
          `Server ${server.name} isn't created at ${PROVIDER_NAMES[server.provider]} yet: retry its creation, or remove it`,
        );
      if (
        edit.changes.name !== undefined &&
        (await manager
          .createQueryBuilder(Server, 's')
          .where('s.team_id = :teamId AND s.id <> :serverId', {
            teamId,
            serverId,
          })
          .andWhere('lower(s.name) = lower(:name)', { name: edit.changes.name })
          .getExists())
      )
        throw new ConflictException(
          `This team already has a server named ${edit.changes.name}`,
        );
      if (edit.fields.length)
        await manager.update(Server, serverId, edit.changes);
      return { ...edit, name: edit.changes.name ?? server.name };
    });
    if (edit.fields.length) {
      await this.activity.record({
        teamId,
        kind: 'server.edited',
        message: `Server ${edit.name} edited: ${edit.fields.join(', ')}`,
        link: `/teams/${teamId}/servers/${serverId}`,
        serverId,
        actorId: userId,
      });
      await this.activity.changed(teamId, { kind: 'server', id: serverId });
    }
    return this.get(teamId, serverId);
  }

  async scanHostKey(
    teamId: string,
    serverId: string,
  ): Promise<ScannedHostKeyDto> {
    const server = await this.find(teamId, serverId);
    refuseCluster(server, 'Host keys');
    try {
      const scanned = await this.ssh.scanHostKey(
        server.host as string,
        server.port,
      );
      await this.servers.update(server.id, { scannedHostKey: scanned.hostKey });
      return { fingerprint: scanned.fingerprint };
    } catch (error) {
      if (error instanceof HostKeyScanError)
        throw new UnprocessableEntityException(error.message);
      throw error;
    }
  }

  /**
   * Queues a bootstrap. For a server Zillsh creates at a provider whose
   * creation hasn't succeeded yet, this is Retry of the creation instead: a
   * new server.create run, which goes on from what is recorded. For the
   * cluster, it is its check: the first one, and Check again.
   */
  async bootstrap(
    teamId: string,
    serverId: string,
    userId: string,
    confirmedFingerprint?: string,
  ): Promise<RunDto> {
    const { run, name, create, check } = await this.dataSource.transaction(
      async (manager) => {
        const server = await manager.findOne(Server, {
          where: { id: serverId, teamId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!server) throw new NotFoundException('Server not found');
        if (await manager.existsBy(Run, { serverId, status: In(ACTIVE_RUN) }))
          throw new ConflictException(
            'A run is already queued or running for this server',
          );

        if (server.provider && !(await this.created(manager, serverId))) {
          server.status = 'creating';
          await manager.save(server);
          return {
            run: await this.newCreateRun(manager, server, userId),
            name: server.name,
            create: server,
            check: false,
          };
        }
        const check = server.kind === 'cluster';
        if (!check && !server.hostKey) {
          if (!server.scannedHostKey)
            throw new ConflictException(
              "Check the connection first, to read the server's host key",
            );
          if (fingerprint(server.scannedHostKey) !== confirmedFingerprint)
            throw new ConflictException(
              'The fingerprint does not match the host key the server offered. Check the connection again.',
            );
          server.hostKey = server.scannedHostKey;
        }
        server.status = 'bootstrapping';
        await manager.save(server);
        const run = await manager.save(
          manager.create(Run, {
            serverId,
            playbook: check ? CLUSTER_CHECK_RUN : 'server_bootstrap',
            status: 'queued',
            createdBy: userId,
          }),
        );
        return { run, name: server.name, create: null, check };
      },
    );

    if (create) {
      await this.queueCreate(create, run, userId);
      return { ...toRunSummary(run), log: run.log, logLength: run.log.length };
    }
    const job: ServerBootstrapJob | ClusterCheckJob = {
      serverId,
      runId: run.id,
    };
    try {
      await this.queue.add(check ? CLUSTER_CHECK : SERVER_BOOTSTRAP, job, {
        jobId: run.id,
        attempts: 1,
        removeOnComplete: 1000,
        removeOnFail: 5000,
      });
    } catch {
      // Without a job the run would wait forever: record why it failed instead.
      await this.runs.update(run.id, {
        status: 'failed',
        log: 'Could not queue the job. Is Redis running?',
      });
      await this.servers.update(serverId, { status: 'failed' });
      throw new ServiceUnavailableException(
        `Could not queue the ${check ? 'check' : 'bootstrap'}. Try again.`,
      );
    }
    await this.activity.record({
      teamId,
      kind: 'server.bootstrap_queued',
      message: check
        ? `Check of cluster ${name} queued`
        : `Bootstrap of server ${name} queued`,
      link: `/teams/${teamId}/servers/${serverId}`,
      serverId,
      actorId: userId,
    });
    return { ...toRunSummary(run), log: run.log, logLength: run.log.length };
  }

  /** Newest first; `q` searches the playbook. */
  async listRuns(
    teamId: string,
    serverId: string,
    query: PageQuery,
  ): Promise<Page<RunSummaryDto>> {
    await this.find(teamId, serverId);
    const [rows, total] = await this.runs.findAndCount({
      where: {
        serverId,
        ...(query.q ? { playbook: ILike(contains(query.q)) } : {}),
      },
      order: { createdAt: 'DESC', id: 'DESC' },
      ...paging(query),
    });
    return { rows: rows.map(toRunSummary), total };
  }

  async getRun(
    teamId: string,
    serverId: string,
    runId: string,
    logOffset = 0,
  ): Promise<RunDto> {
    await this.find(teamId, serverId);
    const run = await this.runs.findOneBy({ id: runId, serverId });
    if (!run) throw new NotFoundException('Run not found');
    return {
      ...toRunSummary(run),
      log: run.log.slice(logOffset),
      logLength: run.log.length,
    };
  }

  /**
   * Removes the server from Zillsh. With `deleteMachine`, for a server Zillsh
   * created at a provider, its machine and then its firewall are deleted
   * there afterwards; if the provider fails, the server stays removed and the
   * answer says what is left, with its ids. Null without `deleteMachine`.
   */
  async remove(
    teamId: string,
    serverId: string,
    deleteMachine = false,
  ): Promise<RemovedServerDto | null> {
    const server = await this.dataSource.transaction(async (manager) => {
      const server = await manager.findOne(Server, {
        where: { id: serverId, teamId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!server) throw new NotFoundException('Server not found');
      if (deleteMachine && !server.provider)
        throw new BadRequestException(
          'deleteMachine is only for a server Zillsh created at a provider',
        );
      if (await manager.existsBy(Run, { serverId, status: In(ACTIVE_RUN) }))
        throw new ConflictException(
          'Wait for the current run to finish before deleting this server',
        );
      const [folder] = (await manager.query(
        'SELECT name FROM backup_storages WHERE server_id = $1',
        [serverId],
      )) as { name: string }[];
      if (folder)
        throw new ConflictException(
          `Remove the backup storage ${folder.name} first: its backup folder is on this server`,
        );
      try {
        await manager.delete(Server, server.id);
      } catch (error) {
        // instances reference servers with ON DELETE RESTRICT (23001).
        const code = (error as { driverError?: { code?: string } }).driverError
          ?.code;
        if (code === '23001' || code === '23503')
          throw new ConflictException(
            'Remove the instances on this server first',
          );
        throw error;
      }
      return server;
    });
    return deleteMachine ? this.deleteMachine(server) : null;
  }

  /** The machine, then its firewall, at the provider. Never throws: the server is removed already. */
  private async deleteMachine(server: Server): Promise<RemovedServerDto> {
    const name = PROVIDER_NAMES[server.provider!];
    const { providerId: machineId, providerFirewallId: firewallId } = server;
    const result = {
      machineDeleted: false,
      machineId,
      firewallId,
      error: null,
    };
    // Nothing was created there: nothing to ask the provider.
    if (!machineId && !firewallId) return { ...result, machineDeleted: true };
    const why = (error: unknown) =>
      error instanceof ProviderError || error instanceof NotFoundException
        ? error.message
        : `${name} couldn't be asked`;
    let step = 'machine';
    try {
      const { provider, token } = await this.integrations.provider(
        server.teamId,
        server.provider!,
      );
      if (machineId) await provider.deleteMachine(token, machineId);
      result.machineDeleted = true;
      step = 'firewall';
      if (firewallId) await provider.deleteFirewall(token, firewallId);
      return result;
    } catch (error) {
      if (!(error instanceof ProviderError))
        this.logger.error(
          `Deleting ${step} of server ${server.id} at ${name} failed: ${(error as Error).message}`,
        );
      return {
        ...result,
        error:
          step === 'machine' && machineId
            ? `${name} didn't delete the machine ${machineId} (${why(error)}). Delete it${firewallId ? `, and its firewall ${firewallId},` : ''} in ${name}'s console.`
            : `${machineId ? `The machine ${machineId} is deleted, but ` : ''}${name} didn't delete the firewall ${firewallId} (${why(error)}). Delete it in ${name}'s console.`,
      };
    }
  }

  /** Whether a server Zillsh creates at a provider was created: its server.create run succeeded once. */
  private created(manager: EntityManager, serverId: string): Promise<boolean> {
    return manager.existsBy(Run, {
      serverId,
      playbook: SERVER_CREATE_RUN,
      status: 'success',
    });
  }

  private newCreateRun(
    manager: EntityManager,
    server: Server,
    userId: string,
  ): Promise<Run> {
    return manager.save(
      manager.create(Run, {
        serverId: server.id,
        playbook: SERVER_CREATE_RUN,
        status: 'queued',
        createdBy: userId,
      }),
    );
  }

  /** Its server.create job, ids only, and Activity's row; 503 when Redis can't take it. */
  private async queueCreate(
    server: Server,
    run: Run,
    userId: string,
  ): Promise<void> {
    const job: ServerCreateJob = { serverId: server.id, runId: run.id };
    try {
      await this.queue.add(SERVER_CREATE, job, {
        jobId: run.id,
        attempts: 1,
        removeOnComplete: 1000,
        removeOnFail: 5000,
      });
    } catch {
      // Without a job the run would wait forever: record why it failed instead.
      await this.runs.update(run.id, {
        status: 'failed',
        log: 'Could not queue the job. Is Redis running?',
      });
      await this.servers.update(server.id, { status: 'failed' });
      throw new ServiceUnavailableException(
        'Could not queue the creation. Try again.',
      );
    }
    await this.activity.changed(server.teamId, {
      kind: 'server',
      id: server.id,
    });
    await this.activity.record({
      teamId: server.teamId,
      kind: 'server.create_queued',
      message: `Creation of server ${server.name} at ${PROVIDER_NAMES[server.provider!]} queued`,
      link: `/teams/${server.teamId}/servers/${server.id}`,
      serverId: server.id,
      actorId: userId,
    });
  }

  private async find(teamId: string, serverId: string): Promise<Server> {
    const server = await this.servers.findOneBy({ id: serverId, teamId });
    if (!server) throw new NotFoundException('Server not found');
    return server;
  }

  private toDto(server: Server, latest: Run | null): ServerDto {
    return {
      ...toSummary(server),
      publicKey: server.publicKey,
      thisServer: server.thisServer,
      hostKeyFingerprint: server.hostKey ? fingerprint(server.hostKey) : null,
      facts: toFacts(server.facts),
      latestRun: latest && toRunSummary(latest),
    };
  }
}
