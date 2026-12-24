import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Queue } from 'bullmq';
import { DataSource, type EntityManager, In, Not } from 'typeorm';
import { ENGINE_QUEUE } from '../../engine/engine.module.js';
import { BACKUP_FOLDER, type BackupFolderJob } from '../../engine/jobs.js';
import { HOST_KEY_TYPES } from '../../engine/rclone/rclone.js';
import { fingerprint, SshTools } from '../../engine/ssh/ssh-tools.js';
import { ActivityService } from '../activity/activity.service.js';
import { Instance } from '../instances/entities.js';
import { lockReadyServer } from '../instances/server-ready.js';
import { SecretBox } from '../secrets/secret-box.js';
import { Run, Server } from '../servers/entities.js';
import { refuseCluster } from '../servers/not-a-cluster.js';
import type {
  ChangeStorageDto,
  NewStorageDto,
  PublicKeyDto,
  RemoveStorageDto,
  StorageDto,
  StorageRemovalDto,
  StorageTestDto,
} from './dto.js';
import { Backup, BackupStorage, type StorageKind } from './entities.js';
import {
  becomesDefault,
  defaultRefusal,
  removalRefusal,
  storageConflict,
} from './storage-rules.js';
import { BackupStores } from './stores.js';

/** The object of a kind's fields in a request body. */
const FIELDS: Record<StorageKind, 's3' | 'sftp' | 'serverFolder'> = {
  s3: 's3',
  sftp: 'sftp',
  server_folder: 'serverFolder',
};

/** Postgres's unique violation, and the index it hit. */
const uniqueViolation = (error: unknown) => {
  const driver = (
    error as { driverError?: { code?: string; constraint?: string } }
  ).driverError;
  return driver?.code === '23505' ? (driver.constraint ?? '') : null;
};

/** The scan's names for HOST_KEY_TYPES: ed25519 first, then ECDSA, then RSA. */
const SCAN_TYPES = ['ed25519', 'ecdsa', 'rsa'];

function toStorageDto(
  s: BackupStorage,
  backups: number,
  serverName: string | null,
): StorageDto {
  return {
    id: s.id,
    name: s.name,
    kind: s.kind,
    isDefault: s.isDefault,
    status: s.status,
    runId: s.kind === 'server_folder' ? s.runId : null,
    s3:
      s.kind === 's3'
        ? {
            endpoint: s.endpoint ?? '',
            region: s.region ?? '',
            bucket: s.bucket ?? '',
            prefix: s.prefix,
            accessKey: s.accessKey ?? '',
          }
        : null,
    sftp:
      s.kind === 'sftp'
        ? {
            host: s.host ?? '',
            port: s.port ?? 22,
            user: s.user ?? '',
            path: s.path ?? '',
            auth: s.password ? 'password' : 'key',
            hostKeyFingerprint: s.hostKey ? fingerprint(s.hostKey) : null,
          }
        : null,
    serverFolder:
      s.kind === 'server_folder'
        ? {
            serverId: s.serverId ?? '',
            serverName: serverName ?? '',
            folder: s.folder ?? '',
            path: s.path,
          }
        : null,
    keepDaily: s.keepDaily,
    keepWeekly: s.keepWeekly,
    keepMonthly: s.keepMonthly,
    backups,
    createdAt: s.createdAt,
  };
}

/**
 * A team's backup storages (T-093, decision 0011): S3-compatible, SFTP, or a
 * folder on one of its servers, with one default. Secrets are stored
 * encrypted and never returned.
 */
@Injectable()
export class BackupStoragesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly secrets: SecretBox,
    private readonly ssh: SshTools,
    private readonly stores: BackupStores,
    private readonly activity: ActivityService,
    @InjectQueue(ENGINE_QUEUE) private readonly queue: Queue,
  ) {}

  /** By name. */
  async list(teamId: string): Promise<StorageDto[]> {
    const storages = await this.dataSource.manager.find(BackupStorage, {
      where: { teamId },
      relations: { server: true },
      order: { name: 'ASC', id: 'ASC' },
    });
    const counts = await this.counts(teamId);
    return storages.map((s) =>
      toStorageDto(s, counts.get(s.id) ?? 0, s.server?.name ?? null),
    );
  }

  async get(teamId: string, id: string): Promise<StorageDto> {
    const storage = await this.dataSource.manager.findOne(BackupStorage, {
      where: { id, teamId },
      relations: { server: true },
    });
    if (!storage) throw new NotFoundException('Backup storage not found');
    const counts = await this.counts(teamId, id);
    return toStorageDto(
      storage,
      counts.get(id) ?? 0,
      storage.server?.name ?? null,
    );
  }

  /**
   * Adds a storage. S3 must take a test write first (422). SFTP and server
   * folders get a key of their own; an SFTP storage is `untested` until a
   * test records its host key, and a server folder `setting_up` while
   * backup_folder sets it up on its server.
   */
  async create(
    teamId: string,
    input: NewStorageDto,
    userId: string,
  ): Promise<StorageDto> {
    this.onlyFieldsOf(input.kind, input, true);
    const name = input.name.trim();
    const fields: Partial<BackupStorage> = {};
    if (input.kind === 's3') {
      const s3 = input.s3;
      if (!s3?.secretKey)
        throw new BadRequestException('s3.secretKey is required');
      Object.assign(fields, {
        endpoint: s3.endpoint.replace(/\/$/, ''),
        region: s3.region,
        bucket: s3.bucket,
        prefix: s3.prefix ?? '',
        accessKey: s3.accessKey,
        secretKey: this.secrets.encrypt(s3.secretKey),
        status: 'ready',
      });
      await this.writable({ name, kind: 's3', ...fields } as BackupStorage);
    } else {
      const { privateKey, publicKey } = await this.ssh.generateKeyPair();
      Object.assign(fields, {
        privateKey: this.secrets.encrypt(privateKey),
        publicKey,
      });
      if (input.kind === 'sftp') {
        const sftp = input.sftp as NonNullable<NewStorageDto['sftp']>;
        Object.assign(fields, {
          host: sftp.host,
          port: sftp.port ?? 22,
          user: sftp.user,
          path: sftp.path,
          password: sftp.password ? this.secrets.encrypt(sftp.password) : null,
          status: 'untested',
        });
      } else {
        const folder = input.serverFolder as NonNullable<
          NewStorageDto['serverFolder']
        >;
        Object.assign(fields, {
          serverId: folder.serverId,
          folder: folder.folder,
          status: 'setting_up',
        });
      }
    }

    const { storage, runId } = await this.save(async (manager) => {
      if (await manager.existsBy(BackupStorage, { teamId, name }))
        throw new ConflictException(`This team has a storage named ${name}`);
      let runId: string | null = null;
      if (input.kind === 'server_folder')
        runId = await this.folderRun(
          manager,
          teamId,
          fields.serverId as string,
          userId,
        );
      const others = await manager.countBy(BackupStorage, { teamId });
      const isDefault = becomesDefault(input.isDefault, others);
      if (isDefault)
        await manager.update(
          BackupStorage,
          { teamId, isDefault: true },
          { isDefault: false },
        );
      const storage = await manager.save(
        manager.create(BackupStorage, {
          ...fields,
          teamId,
          name,
          kind: input.kind,
          isDefault,
          runId,
          keepDaily: input.keepDaily ?? 7,
          keepWeekly: input.keepWeekly ?? 4,
          keepMonthly: input.keepMonthly ?? 3,
        }),
      );
      return { storage, runId };
    });
    if (runId)
      await this.enqueueFolder(
        { storageId: storage.id, runId, state: 'present' },
        storage,
      );
    await this.activity.changed(teamId, {
      kind: 'backup_storage',
      id: storage.id,
    });
    return this.get(teamId, storage.id);
  }

  /**
   * Changes a storage's name, retention, default or fields, the ones of its
   * own kind only. An S3 storage must still take a test write; a new SFTP
   * host or port forgets the host key, and takes a password only with the
   * change (400); a server folder's new folder, or one that failed to set up,
   * is set up again.
   */
  async change(
    teamId: string,
    id: string,
    input: ChangeStorageDto,
    userId: string,
  ): Promise<StorageDto> {
    const queued = await this.save(async (manager) => {
      const storage = await this.lock(manager, teamId, id);
      if (storage.status === 'removing')
        throw storageConflict('busy', `${storage.name} is being removed`);
      this.onlyFieldsOf(storage.kind, input, false);
      const refusal = defaultRefusal(storage, input.isDefault);
      if (refusal) throw refusal;

      const name = input.name?.trim();
      if (name !== undefined && name !== storage.name) {
        if (await manager.existsBy(BackupStorage, { teamId, name }))
          throw new ConflictException(`This team has a storage named ${name}`);
        storage.name = name;
      }
      storage.keepDaily = input.keepDaily ?? storage.keepDaily;
      storage.keepWeekly = input.keepWeekly ?? storage.keepWeekly;
      storage.keepMonthly = input.keepMonthly ?? storage.keepMonthly;

      if (input.s3) {
        Object.assign(storage, {
          endpoint: input.s3.endpoint.replace(/\/$/, ''),
          region: input.s3.region,
          bucket: input.s3.bucket,
          prefix: input.s3.prefix ?? '',
          accessKey: input.s3.accessKey,
          ...(input.s3.secretKey && {
            secretKey: this.secrets.encrypt(input.s3.secretKey),
          }),
        });
        await this.writable(storage);
      }
      if (input.sftp) {
        const { host, port, user, path, password } = input.sftp;
        // The recorded host key is the old address's: never trust it for a new one.
        if (
          (host !== undefined && host !== storage.host) ||
          (port !== undefined && port !== storage.port)
        ) {
          // Nor is its stored password sent there: only one entered for the new address.
          if (storage.password && password === undefined)
            throw new BadRequestException(
              `sftp.password must be entered again to change the host or port: the stored one is for ${storage.host} port ${storage.port} only`,
            );
          Object.assign(storage, { hostKey: null, status: 'untested' });
        }
        storage.host = host ?? storage.host;
        storage.port = port ?? storage.port;
        storage.user = user ?? storage.user;
        storage.path = path ?? storage.path;
        if (password !== undefined)
          storage.password = password && this.secrets.encrypt(password);
      }
      let runId: string | null = null;
      const folder = input.serverFolder?.folder;
      if (
        folder !== undefined &&
        (folder !== storage.folder || storage.status === 'failed')
      ) {
        if (storage.status === 'setting_up')
          throw storageConflict(
            'busy',
            `${storage.name} is being set up: change it once that run ends`,
          );
        const backups = await manager.countBy(Backup, { storageId: id });
        // The user moves to the new folder: backups in the old one would be out of its reach.
        if (folder !== storage.folder && backups > 0)
          throw storageConflict(
            'has_backups',
            `${storage.name} holds ${backups} backup${backups === 1 ? '' : 's'} in ${storage.folder}: its folder can't change`,
            { backups },
          );
        runId = await this.folderRun(
          manager,
          teamId,
          storage.serverId as string,
          userId,
        );
        Object.assign(storage, { folder, runId, status: 'setting_up' });
      }
      if (input.isDefault && !storage.isDefault) {
        await manager.update(
          BackupStorage,
          { teamId, isDefault: true },
          { isDefault: false },
        );
        storage.isDefault = true;
      }
      await manager.save(storage);
      return runId ? { storage, runId } : null;
    });
    if (queued)
      await this.enqueueFolder(
        { storageId: id, runId: queued.runId, state: 'present' },
        queued.storage,
      );
    await this.activity.changed(teamId, { kind: 'backup_storage', id });
    return this.get(teamId, id);
  }

  /**
   * Removes a storage, as decision 0011's point 9 allows. S3 and SFTP go at
   * once, their backups' files first when deleteBackups: if the storage
   * refuses, nothing is removed. A server folder is taken down by
   * backup_folder on its server, and goes once that run succeeds.
   */
  async remove(
    teamId: string,
    id: string,
    input: RemoveStorageDto,
    userId: string,
  ): Promise<StorageRemovalDto> {
    const deleteBackups = input.deleteBackups === true;
    const removed = await this.dataSource.transaction(async (manager) => {
      const storage = await this.lock(manager, teamId, id);
      const pickedBy = await manager.find(Instance, {
        where: { backupStorageId: id },
        select: { id: true, name: true },
        order: { name: 'ASC' },
      });
      const backups = await manager.find(Backup, {
        where: { storageId: id },
        select: { id: true, key: true, status: true },
      });
      const refusal = removalRefusal(
        storage,
        {
          pickedBy: pickedBy.map(({ id, name }) => ({ id, name })),
          others: await manager.countBy(BackupStorage, {
            teamId,
            id: Not(id),
          }),
          backups: backups.length,
          busy:
            storage.status === 'setting_up' ||
            backups.some(
              (b) => b.status === 'queued' || b.status === 'running',
            ),
        },
        deleteBackups,
      );
      if (refusal) throw refusal;

      if (storage.kind === 'server_folder') {
        const runId = await this.folderRun(
          manager,
          teamId,
          storage.serverId as string,
          userId,
        );
        await manager.update(BackupStorage, id, {
          status: 'removing',
          runId,
        });
        return { storage, runId, deleted: [] };
      }
      // The files first: a storage that refuses keeps everything, and says why.
      try {
        await this.stores.deleteBackups(
          storage,
          backups.map((b) => b.key),
        );
      } catch (error) {
        throw new ServiceUnavailableException(
          `Could not delete the backups from ${storage.name}, so nothing was removed: ${(error as Error).message}`,
        );
      }
      if (backups.length)
        await manager.delete(Backup, { id: In(backups.map((b) => b.id)) });
      await manager.delete(BackupStorage, id);
      return { storage, runId: null, deleted: backups.map((b) => b.id) };
    });
    if (removed.runId)
      await this.enqueueFolder(
        {
          storageId: id,
          runId: removed.runId,
          state: 'absent',
          ...(deleteBackups && { deleteBackups: true }),
        },
        removed.storage,
      );
    for (const backupId of removed.deleted)
      await this.activity.changed(teamId, { kind: 'backup', id: backupId });
    await this.activity.changed(teamId, { kind: 'backup_storage', id });
    return { runId: removed.runId };
  }

  /**
   * Test connection: a test write, over SFTP from the control plane. An SFTP
   * storage without a recorded host key takes the one it finds now, if the
   * test succeeds with it, and is `ready` from then on.
   */
  async test(teamId: string, id: string): Promise<StorageTestDto> {
    const storage = await this.dataSource.manager.findOneBy(BackupStorage, {
      id,
      teamId,
    });
    if (!storage) throw new NotFoundException('Backup storage not found');
    if (storage.status === 'setting_up' || storage.status === 'removing')
      throw storageConflict(
        'busy',
        `${storage.name} is being ${storage.status === 'removing' ? 'removed' : 'set up'}: test it once that run ends`,
      );
    let error: string | null = null;
    try {
      if (storage.kind === 'sftp' && !storage.hostKey) {
        const { hostKey } = await this.ssh.scanHostKey(
          storage.host as string,
          storage.port as number,
          SCAN_TYPES,
        );
        if (!HOST_KEY_TYPES.includes(hostKey.split(' ')[0]))
          throw new Error(`Its host key is of an unsupported type`);
        await this.stores.check(storage, hostKey);
        // Recorded only now, and only if no edit changed the address meanwhile.
        await this.dataSource.query(
          `UPDATE backup_storages SET host_key = $2, status = 'ready'
           WHERE id = $1 AND host_key IS NULL AND host = $3 AND port = $4`,
          [id, hostKey, storage.host, storage.port],
        );
        await this.activity.changed(teamId, { kind: 'backup_storage', id });
      } else await this.stores.check(storage);
    } catch (failure) {
      const { name, message } = failure as Error;
      error =
        storage.kind === 's3'
          ? `Zillsh could not write to this storage: ${name}: ${message}`
          : message;
    }
    return { ok: error === null, error, storage: await this.get(teamId, id) };
  }

  async publicKey(teamId: string, id: string): Promise<PublicKeyDto> {
    const storage = await this.dataSource.manager.findOneBy(BackupStorage, {
      id,
      teamId,
    });
    if (!storage) throw new NotFoundException('Backup storage not found');
    if (!storage.publicKey)
      throw new NotFoundException('An S3 storage has no key');
    return { publicKey: storage.publicKey };
  }

  /** The backups each storage of the team holds, any status. */
  private async counts(teamId: string, id?: string) {
    const rows: { storage_id: string; n: number }[] =
      await this.dataSource.query(
        `SELECT storage_id, count(*)::int AS n FROM backups
         WHERE team_id = $1 AND ($2::uuid IS NULL OR storage_id = $2)
         GROUP BY storage_id`,
        [teamId, id ?? null],
      );
    return new Map(rows.map((r) => [r.storage_id, r.n]));
  }

  private async lock(manager: EntityManager, teamId: string, id: string) {
    const storage = await manager.findOne(BackupStorage, {
      where: { id, teamId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!storage) throw new NotFoundException('Backup storage not found');
    return storage;
  }

  /** A transaction whose unique indexes answer 409 when a request raced this one. */
  private async save<T>(work: (manager: EntityManager) => Promise<T>) {
    try {
      return await this.dataSource.transaction(work);
    } catch (error) {
      const index = uniqueViolation(error);
      if (index === 'UQ_backup_storages_server')
        throw new ConflictException(
          'This server holds a backup folder already: one per server',
        );
      if (index === 'UQ_backup_storages_default')
        throw new ConflictException(
          'Another storage became the default meanwhile: try again',
        );
      if (index !== null)
        throw new ConflictException('This team has a storage with that name');
      throw error;
    }
  }

  /** The kind's own object, and no other: `serverFolder` for `server_folder`. */
  private onlyFieldsOf(
    kind: StorageKind,
    input: Partial<Record<'s3' | 'sftp' | 'serverFolder', object>>,
    required: boolean,
  ) {
    for (const other of Object.values(FIELDS))
      if (other !== FIELDS[kind] && input[other] !== undefined)
        throw new BadRequestException(
          `A storage of kind ${kind} takes no ${other}`,
        );
    if (required && input[FIELDS[kind]] === undefined)
      throw new BadRequestException(`${FIELDS[kind]} is required`);
  }

  /** An S3 storage takes a test write before it's saved (422 with the storage's message). */
  private async writable(storage: BackupStorage) {
    try {
      await this.stores.check(storage);
    } catch (error) {
      throw new UnprocessableEntityException(
        `Zillsh could not write to this storage: ${(error as Error).name}: ${(error as Error).message}`,
      );
    }
  }

  /**
   * A queued backup_folder run on a server folder's server, which must be
   * the team's and ready. One run at a time on the folder.
   */
  private async folderRun(
    manager: EntityManager,
    teamId: string,
    serverId: string,
    userId: string,
  ): Promise<string> {
    const server = await manager.findOneBy(Server, { id: serverId, teamId });
    if (!server) throw new NotFoundException('Server not found in this team');
    refuseCluster(server, 'Backup folders');
    if (server.status !== 'ready')
      throw new ConflictException(
        `Server ${server.name} is not ready: bootstrap it first`,
      );
    await lockReadyServer(manager, server.id);
    const run = await manager.save(
      manager.create(Run, {
        serverId: server.id,
        playbook: 'backup_folder',
        status: 'queued',
        createdBy: userId,
      }),
    );
    return run.id;
  }

  private async enqueueFolder(job: BackupFolderJob, storage: BackupStorage) {
    try {
      await this.queue.add(BACKUP_FOLDER, job, {
        jobId: job.runId,
        attempts: 1,
        removeOnComplete: 1000,
        removeOnFail: 5000,
      });
    } catch {
      // Without a job the run would wait forever: record why it failed instead.
      await this.dataSource.manager.update(Run, job.runId, {
        status: 'failed',
        log: 'Could not queue the job. Is Redis running?',
      });
      await this.dataSource.manager.update(BackupStorage, storage.id, {
        status: 'failed',
      });
      throw new ServiceUnavailableException(
        'Could not queue the job. Try again.',
      );
    }
  }
}
