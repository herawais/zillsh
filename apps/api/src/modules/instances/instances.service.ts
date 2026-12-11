import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { contains, type Page, paging } from '../../common/pagination.js';
import { ActivityService } from '../activity/activity.service.js';
import { BackupStorage } from '../backups/entities.js';
import { Run, Server } from '../servers/entities.js';
import { Team } from '../teams/entities.js';
import type { Role } from '../teams/roles.js';
import type {
  CreatedInstanceDto,
  InstanceChangeDto,
  InstanceDetailDto,
  InstanceDto,
  InstancesQuery,
  NewInstanceDto,
  RemovalDto,
  UpdateDto,
  UpdateInstanceDto,
} from './dto.js';
import { Instance } from './entities.js';
import { allowed } from './permissions.js';
import { defaultHostname, domainProblem, newId } from './rules.js';
import { lockReadyServer } from './server-ready.js';
import {
  type Inserted,
  INSTANCE_ID,
  UpdatesService,
} from './updates.service.js';
import { instanceUsage } from './usage.js';
import {
  type Fields,
  instanceLink,
  PYTHON_VERSIONS,
  storageHost,
  toInstanceDto,
} from './views.js';

const FIRST_PORT = 8100;
const LAST_PORT = 8998;

/** Postgres's unique violation, for races the checks before it lost. */
const isUniqueViolation = (error: unknown) =>
  (error as { driverError?: { code?: string } }).driverError?.code === '23505';

@Injectable()
export class InstancesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly updates: UpdatesService,
    private readonly activity: ActivityService,
  ) {}

  /** By name; `q` searches the name and host name. Filters apply before counting. */
  async list(
    teamId: string,
    query: InstancesQuery,
  ): Promise<Page<InstanceDto>> {
    const instances = this.dataSource.manager
      .createQueryBuilder(Instance, 'i')
      .innerJoinAndSelect('i.server', 'server')
      .innerJoinAndSelect('i.team', 'team')
      .where('i.teamId = :teamId', { teamId });
    if (query.status)
      instances.andWhere('i.status = :status', { status: query.status });
    if (query.q)
      instances.andWhere('(i.name ILIKE :q OR i.hostname ILIKE :q)', {
        q: contains(query.q),
      });
    const { take, skip } = paging(query);
    const [rows, total] = await instances
      .orderBy('i.name', 'ASC')
      .limit(take)
      .offset(skip)
      .getManyAndCount();
    return { rows: await this.cards(teamId, rows), total };
  }

  async get(teamId: string, instanceId: string): Promise<InstanceDetailDto> {
    const instance = INSTANCE_ID.test(instanceId)
      ? await this.dataSource.manager.findOne(Instance, {
          where: { id: instanceId, teamId },
          relations: { server: true, team: true },
        })
      : null;
    if (!instance) throw new NotFoundException('Instance not found');
    const [card] = await this.cards(teamId, [instance]);
    return {
      ...card,
      language: instance.language,
      country: instance.country,
      demo: instance.demo,
      pythonVersion: PYTHON_VERSIONS[instance.odooVersion],
      database: `zill_${instance.id}`,
      managedConf: instance.managedConf,
      ...(await this.updates.latest(instance)),
    };
  }

  /**
   * Stores the instance (creating) with its ports, and queues the update that
   * creates its database. The admin password is shown in the answer only.
   */
  async create(
    teamId: string,
    input: NewInstanceDto,
    userId: string,
  ): Promise<CreatedInstanceDto> {
    const domain = this.domainOf(input.domain);
    let inserted: Inserted;
    try {
      inserted = await this.dataSource.transaction(async (manager) => {
        const server = await manager.findOneBy(Server, {
          id: input.serverId,
          teamId,
        });
        if (!server)
          throw new NotFoundException('Server not found in this team');
        if (server.status !== 'ready')
          throw new ConflictException(
            `Server ${server.name} is not ready: bootstrap it first`,
          );
        const team = await manager.findOneByOrFail(Team, { id: teamId });
        if (await manager.existsBy(Instance, { teamId, name: input.name }))
          throw new ConflictException(
            'This team already has an instance with that name',
          );
        const hostname = this.hostnameOf(input.name, domain, team);
        await this.refuseTakenHostname(manager, hostname);

        const ports = await this.freePorts(manager, server.id);
        let id = newId();
        while (await manager.existsBy(Instance, { id })) id = newId();
        const instance = await manager.save(
          manager.create(Instance, {
            id,
            teamId,
            name: input.name,
            serverId: server.id,
            odooVersion: input.odooVersion,
            domain,
            hostname,
            production: input.production ?? false,
            language: input.language ?? 'en_US',
            country: (input.country ?? '').toUpperCase(),
            demo: input.demo ?? false,
            status: 'creating',
            ...ports,
          }),
        );
        return this.updates.insert(manager, instance, {
          trigger: 'create',
          upgrade: 'none',
          database: 'create',
          userId,
        });
      });
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictException('That name or host name is taken');
      throw error;
    }
    const update = await this.updates.announce(inserted);
    return {
      instance: await this.get(teamId, inserted.instance.id),
      update,
      adminPassword: inserted.adminPassword as string, // a create always has one
    };
  }

  /** The domain (owners and admins) and Production (owners). A change queues one update. */
  async change(
    teamId: string,
    instanceId: string,
    input: UpdateInstanceDto,
    actor: { userId: string; role: Role },
  ): Promise<InstanceChangeDto> {
    const domain =
      input.domain === undefined ? undefined : this.domainOf(input.domain);
    let changed: {
      instance: Instance;
      production: boolean;
      inserted: Inserted | null;
      detail: string;
    } | null;
    try {
      changed = await this.dataSource.transaction(async (manager) => {
        const instance = await this.updates.lock(manager, teamId, instanceId);
        this.updates.notRemoving(instance);
        const changes: {
          production?: boolean;
          domain?: string | null;
          hostname?: string;
        } = {};
        if (
          input.production !== undefined &&
          input.production !== instance.production
        ) {
          if (!allowed(actor.role, 'production', instance))
            throw new ForbiddenException(
              'Only owners switch Production on or off',
            );
          changes.production = input.production;
        }
        if (domain !== undefined && domain !== instance.domain) {
          const team = await manager.findOneByOrFail(Team, { id: teamId });
          const hostname = this.hostnameOf(instance.name, domain, team);
          if (hostname !== instance.hostname)
            await this.refuseTakenHostname(manager, hostname);
          changes.domain = domain;
          changes.hostname = hostname;
        }
        if (!Object.keys(changes).length) return null;
        await manager.update(Instance, instance.id, changes);
        Object.assign(instance, changes);
        const production = changes.production !== undefined;
        // Without a database yet, the change is only stored: the update that
        // creates the database applies it.
        const inserted = (await this.updates.follows(manager, instance))
          ? await this.updates.insert(manager, instance, {
              trigger: production ? 'production' : 'domain',
              upgrade: 'none',
              database: 'keep',
              userId: actor.userId,
            })
          : null;
        return {
          instance,
          production,
          inserted,
          detail: production
            ? `production switched ${instance.production ? 'on' : 'off'}`
            : `host name now ${instance.hostname}`,
        };
      });
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictException('That host name is taken');
      throw error;
    }
    let update: UpdateDto | null = null;
    if (changed?.inserted)
      update = await this.updates.announce(changed.inserted, changed.detail);
    if (changed?.production) {
      const { instance } = changed;
      await this.activity.record({
        teamId,
        kind: 'instance.production_changed',
        message: `Production switched ${instance.production ? 'on' : 'off'} for ${instance.name}`,
        link: instanceLink(teamId, instance.id),
        instanceId: instance.id,
        serverId: instance.serverId,
        actorId: actor.userId,
      });
    }
    if (changed)
      await this.activity.changed(teamId, { kind: 'instance', id: instanceId });
    return { instance: await this.get(teamId, instanceId), update };
  }

  /** Runs instance_remove; the engine deletes the instance when it succeeds. */
  async remove(
    teamId: string,
    instanceId: string,
    confirmName: string | undefined,
    actor: { userId: string; role: Role },
  ): Promise<RemovalDto> {
    const { instance, run } = await this.dataSource.transaction(
      async (manager) => {
        const instance = await this.updates.lock(manager, teamId, instanceId);
        if (!allowed(actor.role, 'remove', instance))
          throw new ForbiddenException(
            'Only owners remove a production instance',
          );
        // As restore asks for the host name: the name, typed, for production.
        if (instance.production && confirmName !== instance.name)
          throw new BadRequestException(
            "confirmName must be the instance's name, typed to remove a production instance",
          );
        if (instance.status === 'removing')
          throw new ConflictException('This instance is already being removed');
        await lockReadyServer(manager, instance.serverId);
        const run = await manager.save(
          manager.create(Run, {
            serverId: instance.serverId,
            playbook: 'instance_remove',
            status: 'queued',
            createdBy: actor.userId,
          }),
        );
        await manager.update(Instance, instance.id, {
          status: 'removing',
          removalRunId: run.id,
        });
        return { instance, run };
      },
    );
    await this.activity.changed(teamId, { kind: 'instance', id: instance.id });
    await this.updates.announceRemoval(instance, run.id, actor.userId);
    return { runId: run.id };
  }

  /** Cards for instances of one team, loaded with their server and team. */
  private async cards(
    teamId: string,
    instances: Instance[],
  ): Promise<Fields<InstanceDto>[]> {
    const usage = await instanceUsage(this.dataSource, instances);
    const storage = await this.dataSource.manager.findOneBy(BackupStorage, {
      teamId,
    });
    const host = storageHost(storage?.endpoint);
    return instances.map((i) =>
      toInstanceDto(i, i.server.name, i.team.tls, usage.get(i.id), host),
    );
  }

  /** A checked, lower-case custom domain, or null for none. */
  private domainOf(domain: string | null | undefined): string | null {
    if (!domain) return null;
    const lower = domain.toLowerCase();
    const problem = domainProblem(lower);
    if (problem) throw new BadRequestException(problem);
    return lower;
  }

  private hostnameOf(name: string, domain: string | null, team: Team) {
    if (domain) return domain;
    if (!team.baseDomain)
      throw new ConflictException(
        "Set the team's base domain in its settings, or give the instance a domain of its own",
      );
    return defaultHostname(name, team.baseDomain);
  }

  private async refuseTakenHostname(manager: EntityManager, hostname: string) {
    if (await manager.existsBy(Instance, { hostname }))
      throw new ConflictException(
        `Another instance already answers at ${hostname}`,
      );
  }

  /** HTTP and gevent ports, two in a row from 8100, unused on the server. */
  private async freePorts(manager: EntityManager, serverId: string) {
    // Serialises port choices per server, so two new instances never share a port.
    await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `ports:${serverId}`,
    ]);
    const rows: { http_port: number }[] = await manager.query(
      'SELECT http_port FROM instances WHERE server_id = $1',
      [serverId],
    );
    const used = new Set(rows.map((row) => row.http_port));
    let port = FIRST_PORT;
    while (used.has(port)) port += 2;
    if (port > LAST_PORT)
      throw new ConflictException(
        'This server has no free ports left for instances',
      );
    return { httpPort: port, geventPort: port + 1 };
  }
}
