import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { DataSource, type EntityManager } from 'typeorm';
import { loadConfig } from '../../config/config.js';
import { contains, type Page, paging } from '../../common/pagination.js';
import { type KeyPair, SshTools } from '../../engine/ssh/ssh-tools.js';
import { ActivityService } from '../activity/activity.service.js';
import { toBackupRepository } from '../backups/backups.service.js';
import { Backup, BackupStorage } from '../backups/entities.js';
import {
  type BackupPlan,
  type PlannedRepository,
  planOf,
  recordOf,
} from '../backups/record.js';
import { newBackupKey, notReady, storageOf } from '../backups/stores.js';
import { loginRefusal, odooDown } from '../login-links/rules.js';
import { SecretBox } from '../secrets/secret-box.js';
import { Run, Server } from '../servers/entities.js';
import { noLoginLinks, supportsOf } from '../servers/not-a-cluster.js';
import { teamKeyIds } from '../submodule-keys/chosen-keys.js';
import { Team } from '../teams/entities.js';
import type { Role } from '../teams/roles.js';
import type {
  CreatedInstanceDto,
  DatabaseDto,
  InstanceChangeDto,
  InstanceDetailDto,
  InstanceDto,
  InstancesQuery,
  NewInstanceDto,
  RemovalDto,
  RemoveInstanceDto,
  UpdateDto,
  UpdateInstanceDto,
} from './dto.js';
import {
  Domain,
  Instance,
  type OdooVersion,
  Repository,
  type SettingsKind,
  SettingsVersion,
} from './entities.js';
import { allowed } from './permissions.js';
import { removalChoices, removalJob, removalRefusal } from './removal.js';
import {
  databaseOf,
  defaultHostname,
  domainProblem,
  newId,
  ownHostProblem,
} from './rules.js';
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
  toInstanceDto,
} from './views.js';

const FIRST_PORT = 8100;
const LAST_PORT = 8998;
/** The size of a cluster instance's volume, when none is asked for. */
const DEFAULT_VOLUME_GB = 10;
/** The Database tab's chart: today and the 29 days before. */
const SIZES_SHOWN_DAYS = 30;

/** Postgres's unique violation, for races the checks before it lost. */
const isUniqueViolation = (error: unknown) =>
  (error as { driverError?: { code?: string } }).driverError?.code === '23505';

/** A creation from a backup, prepared before its transaction. */
interface FromBackup {
  backup: Backup;
  plan: BackupPlan;
  odooVersion: OdooVersion;
  /** A new deploy key for each HTTPS repository no repository of the team holds. */
  keys: Map<PlannedRepository, KeyPair>;
}

@Injectable()
export class InstancesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly updates: UpdatesService,
    private readonly activity: ActivityService,
    private readonly ssh: SshTools,
    private readonly secrets: SecretBox,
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
    return { rows: await this.cards(rows), total };
  }

  async get(teamId: string, instanceId: string): Promise<InstanceDetailDto> {
    const instance = INSTANCE_ID.test(instanceId)
      ? await this.dataSource.manager.findOne(Instance, {
          where: { id: instanceId, teamId },
          relations: { server: true, team: true },
        })
      : null;
    if (!instance) throw new NotFoundException('Instance not found');
    const [card] = await this.cards([instance]);
    const off = noLoginLinks(instance.server);
    const refusal = loginRefusal(
      instance,
      await odooDown(this.dataSource.manager, instance),
    );
    return {
      ...card,
      language: instance.language,
      country: instance.country,
      demo: instance.demo,
      pythonVersion: PYTHON_VERSIONS[instance.odooVersion],
      database: databaseOf(instance),
      backupStorageId: instance.backupStorageId,
      managedConf: instance.managedConf,
      volumeGb: instance.volumeGb,
      loginLinks:
        off === null
          ? {
              available: refusal === null,
              code: refusal?.code ?? null,
              reason: refusal?.message ?? null,
            }
          : { available: false, code: null, reason: off },
      ...(await this.updates.latest(instance)),
    };
  }

  /**
   * Stores the instance (creating) with its ports, and queues the update that
   * creates its database. The admin password is shown in the answer only.
   * With a backup (decision 0015), the update restores it instead, and the
   * instance gets the backup's Odoo version, repositories at its commits and
   * settings; no admin password is made. In the cluster it has no ports, but a
   * volume of the size asked for (T-133).
   */
  async create(
    teamId: string,
    input: NewInstanceDto,
    userId: string,
  ): Promise<CreatedInstanceDto> {
    const domain = this.domainOf(input.domain);
    const from = input.backupId ? await this.fromBackup(teamId, input) : null;
    const odooVersion = from?.odooVersion ?? input.odooVersion;
    if (!odooVersion) throw new BadRequestException('odooVersion is required');
    let inserted: Inserted;
    try {
      inserted = await this.dataSource.transaction(async (manager) => {
        // Again, locked: its deletion waits until the update names it.
        if (
          from &&
          !(await manager.findOne(Backup, {
            where: { id: from.backup.id, teamId, status: 'success' },
            lock: { mode: 'pessimistic_read' },
          }))
        )
          throw new NotFoundException('Backup not found');
        const server = await manager.findOneBy(Server, {
          id: input.serverId,
          teamId,
        });
        if (!server)
          throw new NotFoundException('Server not found in this team');
        const inCluster = server.kind === 'cluster';
        if (!inCluster && input.volumeGb !== undefined)
          throw new BadRequestException(
            `volumeGb is for an instance in a cluster, and ${server.name} is a server: leave it out`,
          );
        if (server.status !== 'ready')
          throw new ConflictException(
            inCluster
              ? `${server.name} is not ready: check it first, on its page`
              : `Server ${server.name} is not ready: bootstrap it first`,
          );
        const team = await manager.findOneByOrFail(Team, { id: teamId });
        if (await manager.existsBy(Instance, { teamId, name: input.name }))
          throw new ConflictException(
            'This team already has an instance with that name',
          );
        const hostname = this.hostnameOf(input.name, domain, team);
        await this.refuseTakenHostname(manager, hostname);

        const place = inCluster
          ? { volumeGb: input.volumeGb ?? DEFAULT_VOLUME_GB }
          : await this.freePorts(manager, server.id);
        let id = newId();
        while (await manager.existsBy(Instance, { id })) id = newId();
        const instance = await manager.save(
          manager.create(Instance, {
            id,
            teamId,
            name: input.name,
            serverId: server.id,
            odooVersion,
            domain,
            hostname,
            production: input.production ?? false,
            language: input.language ?? 'en_US',
            country: (input.country ?? '').toUpperCase(),
            demo: input.demo ?? false,
            status: 'creating',
            ...place,
          }),
        );
        await manager.insert(Domain, {
          instanceId: instance.id,
          name: hostname,
          main: true,
        });
        if (from) await this.bringFromBackup(manager, instance, from, userId);
        return this.updates.insert(manager, instance, {
          trigger: 'create',
          upgrade: 'none',
          database: from ? 'restore' : 'create',
          // From a backup, each repository goes to the backup's commit, its target.
          toHeads: !from,
          backup: from?.backup ?? null,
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
      adminPassword: inserted.adminPassword,
      missingRepositories: (from?.plan.repositories ?? [])
        .filter((r) => r.missing)
        .map(toBackupRepository),
    };
  }

  /**
   * A creation from a backup (decision 0015): the team's successful backup,
   * from a storage that can be read, its plan, its Odoo version checked
   * against the request's, and a deploy key made for each HTTPS repository no
   * repository of the team holds (ssh-keygen, before any transaction).
   */
  private async fromBackup(
    teamId: string,
    input: NewInstanceDto,
  ): Promise<FromBackup> {
    if (
      input.language !== undefined ||
      input.country !== undefined ||
      input.demo !== undefined
    )
      throw new BadRequestException(
        "language, country and demo don't go with backupId: the database is the backup's",
      );
    const backup = await this.dataSource.manager.findOne(Backup, {
      where: { id: input.backupId, teamId },
      relations: { storage: true },
    });
    if (!backup) throw new NotFoundException('Backup not found');
    if (backup.status !== 'success')
      throw new ConflictException(
        'Only a finished backup can start an instance',
      );
    const problem = notReady(backup.storage);
    if (problem) throw new ConflictException(problem);
    const plan = await planOf(this.dataSource.manager, backup);
    // The playbook checks it only after building the code and venv.
    if (
      plan.odooVersion &&
      input.odooVersion &&
      input.odooVersion !== plan.odooVersion
    )
      throw new BadRequestException(
        `This backup is of Odoo ${plan.odooVersion}: leave odooVersion out, or give ${plan.odooVersion}`,
      );
    const odooVersion = plan.odooVersion ?? input.odooVersion;
    if (!odooVersion)
      throw new BadRequestException(
        'odooVersion is required: this backup recorded no Odoo version, and its instance is removed',
      );
    const keys = new Map<PlannedRepository, KeyPair>();
    for (const r of plan.repositories)
      if (!r.source && !r.missing)
        keys.set(r, await this.ssh.generateKeyPair());
    return { backup, plan, odooVersion, keys };
  }

  /**
   * The new instance's repositories, in the backup's order, each targeting
   * the backup's commit with the deploy key of the team's repository it
   * comes from (the same key, already on the git host), and its settings as
   * applied versions: odoo.conf's text copied still encrypted.
   */
  private async bringFromBackup(
    manager: EntityManager,
    instance: Instance,
    { plan, keys }: FromBackup,
    userId: string,
  ) {
    let position = 0;
    for (const planned of plan.repositories) {
      if (planned.missing) continue;
      const { recorded, source } = planned;
      const key = keys.get(planned);
      let id = newId();
      while (await manager.existsBy(Repository, { id })) id = newId();
      await manager.insert(Repository, {
        id,
        instanceId: instance.id,
        position: recorded.kind === 'addons' ? ++position : null,
        kind: recorded.kind,
        url: recorded.url,
        // The Enterprise repository's branch is the instance's version.
        branch:
          recorded.kind === 'enterprise'
            ? instance.odooVersion
            : recorded.branch,
        deployPublicKey: source?.deployPublicKey ?? (key as KeyPair).publicKey,
        deployPrivateKey:
          source?.deployPrivateKey ??
          this.secrets.encrypt((key as KeyPair).privateKey),
        webhookSecret: this.secrets.encrypt(randomBytes(32).toString('hex')),
        updateOnPush: !instance.production,
        // Those the team still has (decision 0018, point 8).
        submoduleKeyIds: await teamKeyIds(
          manager,
          instance.teamId,
          recorded.submoduleKeyIds ?? [],
        ),
        target: recorded.commit || null,
      });
    }
    const settings: [SettingsKind, string | null][] = [
      ['odoo_conf', plan.odooConf],
      ['requirements', plan.requirements],
    ];
    for (const [kind, text] of settings)
      if (text !== null)
        await manager.insert(SettingsVersion, {
          instanceId: instance.id,
          kind,
          text,
          status: 'applied',
          createdBy: userId,
        });
  }

  /**
   * Production (owners): a change queues one update. The backup storage
   * (owners and admins, T-093) queues nothing. Domains are changed under
   * /domains since T-084 (DomainsService).
   */
  async change(
    teamId: string,
    instanceId: string,
    input: UpdateInstanceDto,
    actor: { userId: string; role: Role },
  ): Promise<InstanceChangeDto> {
    let picked = false;
    const changed = await this.dataSource.transaction(async (manager) => {
      const instance = await this.updates.lock(manager, teamId, instanceId);
      this.updates.notRemoving(instance);
      if (
        input.backupStorageId !== undefined &&
        input.backupStorageId !== instance.backupStorageId
      ) {
        await this.pickStorage(manager, instance, input.backupStorageId);
        picked = true;
      }
      if (
        input.production === undefined ||
        input.production === instance.production
      )
        return null;
      if (!allowed(actor.role, 'production', instance))
        throw new ForbiddenException('Only owners switch Production on or off');
      await manager.update(Instance, instance.id, {
        production: input.production,
      });
      instance.production = input.production;
      // Without a database yet, the change is only stored: the update that
      // creates the database applies it.
      const inserted = (await this.updates.follows(manager, instance))
        ? await this.updates.insert(manager, instance, {
            trigger: 'production',
            upgrade: 'none',
            database: 'keep',
            userId: actor.userId,
          })
        : null;
      return { instance, inserted };
    });
    let update: UpdateDto | null = null;
    if (!changed) {
      if (picked)
        await this.activity.changed(teamId, {
          kind: 'instance',
          id: instanceId,
        });
      return { instance: await this.get(teamId, instanceId), update };
    }
    const { instance, inserted } = changed;
    const switched = instance.production ? 'on' : 'off';
    if (inserted)
      update = await this.updates.announce(
        inserted,
        `production switched ${switched}`,
      );
    await this.activity.record({
      teamId,
      kind: 'instance.production_changed',
      message: `Production switched ${switched} for ${instance.name}`,
      link: instanceLink(teamId, instance.id),
      instanceId: instance.id,
      serverId: instance.serverId,
      actorId: actor.userId,
    });
    await this.activity.changed(teamId, { kind: 'instance', id: instanceId });
    return { instance: await this.get(teamId, instanceId), update };
  }

  /**
   * The storage the instance's backups go to: one of its team's that isn't
   * being removed, or null for the default. Its share lock makes a removal of
   * the storage wait, and see the pick.
   */
  private async pickStorage(
    manager: EntityManager,
    instance: Instance,
    storageId: string | null,
  ) {
    if (storageId) {
      const storage = await manager.findOne(BackupStorage, {
        where: { id: storageId, teamId: instance.teamId },
        lock: { mode: 'pessimistic_read' },
      });
      if (!storage) throw new NotFoundException('Backup storage not found');
      if (storage.status === 'removing')
        throw new ConflictException(`${storage.name} is being removed`);
    }
    await manager.update(Instance, instance.id, {
      backupStorageId: storageId,
    });
  }

  /**
   * Runs instance_remove; the engine deletes the instance when it succeeds.
   * With a final backup, the backup and its run are stored here, queued, and
   * the removal's job takes it first (T-089).
   */
  async remove(
    teamId: string,
    instanceId: string,
    body: RemoveInstanceDto,
    actor: { userId: string; role: Role },
  ): Promise<RemovalDto> {
    const choices = removalChoices(body);
    const { instance, run, backup } = await this.dataSource.transaction(
      async (manager) => {
        const instance = await this.updates.lock(manager, teamId, instanceId);
        if (!allowed(actor.role, 'remove', instance))
          throw new ForbiddenException(
            'Only owners remove a production instance',
          );
        // As restore asks for the host name: the name, typed, for production.
        if (instance.production && body.confirmName !== instance.name)
          throw new BadRequestException(
            "confirmName must be the instance's name, typed to remove a production instance",
          );
        if (instance.status === 'removing')
          throw new ConflictException('This instance is already being removed');
        if (choices.keepDatabase || choices.keepFilestore) {
          const server = await manager.findOneByOrFail(Server, {
            id: instance.serverId,
          });
          if (!supportsOf(server).keepOnRemoval)
            throw new ConflictException(
              `${server.name} is a cluster, which can't keep the database or the filestore of a removed instance: take a final backup instead`,
            );
        }
        const storage = choices.finalBackup
          ? await storageOf(manager, instance)
          : null;
        const refusal = removalRefusal(choices, {
          hasStorage: !choices.finalBackup || storage !== null,
          hasDatabase: instance.currentUpdateId !== null,
        });
        if (refusal) throw refusal;
        const problem = storage && notReady(storage);
        if (problem) throw new ConflictException(problem);
        await lockReadyServer(manager, instance.serverId);
        const run = await manager.save(
          manager.create(Run, {
            serverId: instance.serverId,
            playbook: 'instance_remove',
            status: 'queued',
            createdBy: actor.userId,
          }),
        );
        const backup =
          choices.finalBackup && storage
            ? await this.finalBackup(manager, instance, storage, actor.userId)
            : null;
        await manager.update(Instance, instance.id, {
          status: 'removing',
          removalRunId: run.id,
        });
        return { instance, run, backup };
      },
    );
    await this.activity.changed(teamId, { kind: 'instance', id: instance.id });
    if (backup)
      await this.activity.record({
        teamId,
        kind: 'backup.queued',
        message: `Final backup of ${instance.name} queued, before its removal`,
        link: `${instanceLink(teamId, instance.id)}/backups`,
        instanceId: instance.id,
        serverId: instance.serverId,
        actorId: actor.userId,
      });
    await this.updates.announceRemoval(
      instance,
      removalJob(instance, run.id, choices, backup?.id ?? null),
      actor.userId,
    );
    return { runId: run.id, backupId: backup?.id ?? null };
  }

  /**
   * The removal's final backup: stored queued with its own run, as a manual
   * backup is, but with no job of its own. The removal's job runs it first,
   * on the same server, so nothing can come between them.
   */
  private async finalBackup(
    manager: EntityManager,
    instance: Instance,
    storage: BackupStorage,
    userId: string,
  ): Promise<Backup> {
    const run = await manager.save(
      manager.create(Run, {
        serverId: instance.serverId,
        playbook: 'instance_backup',
        status: 'queued',
        createdBy: userId,
      }),
    );
    return manager.save(
      manager.create(Backup, {
        teamId: instance.teamId,
        instanceId: instance.id,
        sourceInstanceId: instance.id,
        sourceName: instance.name,
        sourceHostname: instance.hostname,
        storageId: storage.id,
        kind: 'manual',
        key: newBackupKey(storage, instance.teamId, instance.id),
        // Full, and recording what it ran: the way back to a removed instance.
        filestore: true,
        ...(await recordOf(manager, instance)),
        status: 'queued',
        runId: run.id,
        createdBy: userId,
      }),
    );
  }

  /**
   * How to reach the instance's database, and its daily sizes of the last 30
   * days (T-089). Every role that sees the instance may read it.
   */
  async database(teamId: string, instanceId: string): Promise<DatabaseDto> {
    const instance = INSTANCE_ID.test(instanceId)
      ? await this.dataSource.manager.findOne(Instance, {
          where: { id: instanceId, teamId },
          relations: { server: true },
        })
      : null;
    if (!instance) throw new NotFoundException('Instance not found');
    const name = databaseOf(instance);
    const version = instance.server.facts?.postgres_version;
    const cluster =
      instance.server.kind === 'cluster' ? loadConfig().cluster : undefined;
    const service = `${cluster?.postgres}-rw`;
    const sizes: {
      day: string;
      database_bytes: string;
      filestore_bytes: string;
    }[] = await this.dataSource.query(
      `SELECT day::text AS day, database_bytes, filestore_bytes
       FROM instance_sizes
       WHERE instance_id = $1 AND day > (now() AT TIME ZONE 'UTC')::date - $2::int
       ORDER BY day`,
      [instance.id, SIZES_SHOWN_DAYS],
    );
    return {
      name,
      role: `zill_${instance.id}`,
      postgresVersion: typeof version === 'string' ? version : null,
      host: cluster ? service : 'local socket',
      port: 5432,
      connectCommand: cluster
        ? `kubectl -n ${cluster.namespace} exec -it service/${service} -- psql ${name}`
        : `sudo -u ${name} psql ${name}`,
      sizes: sizes.map((s) => ({
        day: s.day,
        databaseBytes: Number(s.database_bytes),
        filestoreBytes: Number(s.filestore_bytes),
      })),
    };
  }

  /** Cards for instances of one team, loaded with their server and team. */
  private async cards(instances: Instance[]): Promise<Fields<InstanceDto>[]> {
    const usage = await instanceUsage(this.dataSource, instances);
    return instances.map((i) =>
      toInstanceDto(i, i.server, i.team.tls, usage.get(i.id)),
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

  /**
   * Every domain of every instance is unique across Zillsh, main or not, and
   * none is Zillsh's own.
   */
  private async refuseTakenHostname(manager: EntityManager, hostname: string) {
    const own = ownHostProblem(hostname, loadConfig().publicUrl);
    if (own) throw new ConflictException(own);
    if (await manager.existsBy(Domain, { name: hostname }))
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
