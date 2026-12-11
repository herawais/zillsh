import { InjectQueue } from '@nestjs/bullmq';
import {
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { DataSource, ILike, In, Repository } from 'typeorm';
import {
  contains,
  type Page,
  type PageQuery,
  paging,
} from '../../common/pagination.js';
import { ENGINE_QUEUE } from '../../engine/engine.module.js';
import {
  SERVER_BOOTSTRAP,
  type ServerBootstrapJob,
} from '../../engine/jobs.js';
import {
  fingerprint,
  HostKeyScanError,
  SshTools,
} from '../../engine/ssh/ssh-tools.js';
import { ActivityService } from '../activity/activity.service.js';
import { SecretBox } from '../secrets/secret-box.js';
import type {
  EditServerDto,
  FactsDto,
  NewServerDto,
  RunDto,
  RunSummaryDto,
  ScannedHostKeyDto,
  ServerDto,
  ServersQuery,
  ServerSummaryDto,
} from './dto.js';
import { ACTIVE_RUN, Run, Server } from './entities.js';
import { planServerEdit } from './server-edit.js';

const text = (value: unknown) =>
  typeof value === 'string' ? value : undefined;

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
  };

// Plain objects, not DTO instances, so they can be spread into larger ones.
const toSummary = (s: Server) => ({
  id: s.id,
  name: s.name,
  host: s.host,
  port: s.port,
  user: s.sshUser,
  status: s.status,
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
  constructor(
    @InjectRepository(Server) private readonly servers: Repository<Server>,
    @InjectRepository(Run) private readonly runs: Repository<Run>,
    @InjectQueue(ENGINE_QUEUE) private readonly queue: Queue,
    private readonly dataSource: DataSource,
    private readonly secrets: SecretBox,
    private readonly ssh: SshTools,
    private readonly activity: ActivityService,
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
    try {
      const scanned = await this.ssh.scanHostKey(server.host, server.port);
      await this.servers.update(server.id, { scannedHostKey: scanned.hostKey });
      return { fingerprint: scanned.fingerprint };
    } catch (error) {
      if (error instanceof HostKeyScanError)
        throw new UnprocessableEntityException(error.message);
      throw error;
    }
  }

  async bootstrap(
    teamId: string,
    serverId: string,
    userId: string,
    confirmedFingerprint?: string,
  ): Promise<RunDto> {
    const { run, name } = await this.dataSource.transaction(async (manager) => {
      const server = await manager.findOne(Server, {
        where: { id: serverId, teamId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!server) throw new NotFoundException('Server not found');
      if (await manager.existsBy(Run, { serverId, status: In(ACTIVE_RUN) }))
        throw new ConflictException(
          'A run is already queued or running for this server',
        );

      if (!server.hostKey) {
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
          playbook: 'server_bootstrap',
          status: 'queued',
          createdBy: userId,
        }),
      );
      return { run, name: server.name };
    });

    const job: ServerBootstrapJob = { serverId, runId: run.id };
    try {
      await this.queue.add(SERVER_BOOTSTRAP, job, {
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
        'Could not queue the bootstrap. Try again.',
      );
    }
    await this.activity.record({
      teamId,
      kind: 'server.bootstrap_queued',
      message: `Bootstrap of server ${name} queued`,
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

  async remove(teamId: string, serverId: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const server = await manager.findOne(Server, {
        where: { id: serverId, teamId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!server) throw new NotFoundException('Server not found');
      if (await manager.existsBy(Run, { serverId, status: In(ACTIVE_RUN) }))
        throw new ConflictException(
          'Wait for the current run to finish before deleting this server',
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
