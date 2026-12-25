import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  type Relation,
} from 'typeorm';
import {
  Instance,
  type OdooVersion,
  type RepositoryKind,
} from '../instances/entities.js';
import { Run, Server } from '../servers/entities.js';
import { Team } from '../teams/entities.js';
import { User } from '../users/user.entity.js';

/** Where backups go (decision 0011): S3-compatible, any SFTP server, or a folder on one of the team's servers. */
export const STORAGE_KINDS = ['s3', 'sftp', 'server_folder'] as const;
export type StorageKind = (typeof STORAGE_KINDS)[number];

/**
 * Whether backups can go to a storage. `ready`: yes. `untested`: an SFTP
 * storage whose host key Test connection hasn't recorded yet. `setting_up`
 * and `removing`: a server folder whose backup_folder run (present or
 * absent) is queued or running. `failed`: a server folder whose last
 * backup_folder run failed; edit it to set it up again, or remove it.
 */
export const STORAGE_STATUSES = [
  'untested',
  'setting_up',
  'ready',
  'failed',
  'removing',
] as const;
export type StorageStatus = (typeof STORAGE_STATUSES)[number];

/** The SFTP user a server folder logs in as (backup_folder, playbook-contract.md). */
export const FOLDER_USER = 'zillsh-backup';

/** A team's place for backups, with its retention. A team has several, and at most one default. */
@Entity('backup_storages')
@Index(['teamId', 'name'], { unique: true })
// At most one default per team, enforced by Postgres.
@Index('UQ_backup_storages_default', ['teamId'], {
  unique: true,
  where: 'is_default',
})
// One folder per server: a server has one zillsh-backup user.
@Index('UQ_backup_storages_server', ['serverId'], {
  unique: true,
  where: 'server_id IS NOT NULL',
})
export class BackupStorage {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'team_id' })
  teamId: string;

  @ManyToOne(() => Team, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'team_id' })
  team: Relation<Team>;

  /** 1 to 60 characters, unique in the team. */
  @Column({ type: 'varchar', length: 60 })
  name: string;

  @Column({ type: 'varchar', length: 16 })
  kind: StorageKind;

  /** Instances without a storage of their own back up here. */
  @Column({ name: 'is_default', default: false })
  isDefault: boolean;

  @Column({ type: 'varchar', length: 16, default: 'ready' })
  status: StorageStatus;

  // s3: as before M19.
  @Column({ type: 'varchar', nullable: true })
  endpoint: string | null;

  @Column({ type: 'varchar', nullable: true })
  region: string | null;

  @Column({ type: 'varchar', nullable: true })
  bucket: string | null;

  /** s3: backups' keys start with it. Empty for the others, whose path holds them. */
  @Column({ default: '' })
  prefix: string;

  @Column({ name: 'access_key', type: 'varchar', nullable: true })
  accessKey: string | null;

  /** Encrypted with SecretBox. Never returned by the API. */
  @Column({ name: 'secret_key', type: 'text', nullable: true })
  secretKey: string | null;

  // sftp: any SSH server. A server folder takes its server's address instead.
  @Column({ type: 'varchar', length: 253, nullable: true })
  host: string | null;

  @Column({ type: 'int', nullable: true })
  port: number | null;

  @Column({ name: 'sftp_user', type: 'varchar', length: 64, nullable: true })
  user: string | null;

  /** sftp: the folder backups go under. A server folder: backup_folder's result `path`, once it ran. */
  @Column({ type: 'varchar', length: 300, nullable: true })
  path: string | null;

  /** sftp: "<type> <key>", recorded by the first successful Test connection, checked on every use after. */
  @Column({ name: 'host_key', type: 'text', nullable: true })
  hostKey: string | null;

  /** sftp and server folders: the storage's own ed25519 key, one authorized_keys line. */
  @Column({ name: 'public_key', type: 'varchar', nullable: true })
  publicKey: string | null;

  /** Its private half. Encrypted with SecretBox. Never returned by the API. */
  @Column({ name: 'private_key', type: 'text', nullable: true })
  privateKey: string | null;

  /** sftp only: logs in with it instead of the key when set. Encrypted with SecretBox. Never returned by the API. */
  @Column({ type: 'text', nullable: true })
  password: string | null;

  // server_folder: a folder on one of the team's servers, never changed.
  @Column({ name: 'server_id', type: 'uuid', nullable: true })
  serverId: string | null;

  // RESTRICT: a server can't be deleted while a folder of it is a storage.
  @ManyToOne(() => Server, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'server_id' })
  server: Relation<Server> | null;

  @Column({ type: 'varchar', length: 300, nullable: true })
  folder: string | null;

  /** server_folder: its latest backup_folder run, present or absent. */
  @Column({ name: 'run_id', type: 'uuid', nullable: true })
  runId: string | null;

  @ManyToOne(() => Run, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'run_id' })
  run: Relation<Run> | null;

  @Column({ name: 'keep_daily', type: 'int', default: 7 })
  keepDaily: number;

  @Column({ name: 'keep_weekly', type: 'int', default: 4 })
  keepWeekly: number;

  @Column({ name: 'keep_monthly', type: 'int', default: 3 })
  keepMonthly: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

export type BackupStatus = 'queued' | 'running' | 'success' | 'failed';

/**
 * One repository as a backup recorded it (decision 0015, point 9): what the
 * instance's last successful update deployed, in addons path order.
 */
export interface BackupRepository {
  /** The repository's id when it was recorded: it may be gone since. */
  id: string;
  /** `acme/addons`, from the URL. */
  name: string;
  url: string;
  kind: RepositoryKind;
  branch: string;
  /** The full commit last deployed; '' when none was reported. */
  commit: string;
  /** The submodule keys it chose, by id, never a key. Absent from backups before decision 0018. */
  submoduleKeyIds?: string[];
}

/** A copy of an instance's database, and its filestore unless database only, in one of its team's storages. */
@Entity('backups')
@Index(['instanceId', 'createdAt'])
@Index(['storageId'])
export class Backup {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'team_id' })
  teamId: string;

  @ManyToOne(() => Team, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'team_id' })
  team: Relation<Team>;

  /** Null once the instance is removed; its id, name and host name are kept below. */
  @Column({ name: 'instance_id', type: 'varchar', length: 8, nullable: true })
  instanceId: string | null;

  @ManyToOne(() => Instance, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'instance_id' })
  instance: Relation<Instance> | null;

  @Column({ name: 'source_instance_id', type: 'varchar', length: 8 })
  sourceInstanceId: string;

  @Column({ name: 'source_name', type: 'varchar', length: 32 })
  sourceName: string;

  @Column({ name: 'source_hostname' })
  sourceHostname: string;

  /**
   * The storage that holds it, for good (decision 0011, point 6). A storage
   * is removed only once its backups are deleted, so this always leads
   * somewhere.
   */
  @Column({ name: 'storage_id', type: 'uuid' })
  storageId: string;

  @ManyToOne(() => BackupStorage, { nullable: false })
  @JoinColumn({ name: 'storage_id' })
  storage: Relation<BackupStorage>;

  @Column({ type: 'varchar', length: 16 })
  kind: 'scheduled' | 'manual';

  /**
   * The objects are <key>/database.dump and <key>/filestore.tar.gz, in the
   * bucket or under the SFTP path; <key>/odoo.zip too once exported.
   */
  @Column()
  key: string;

  /**
   * Its contents (decision 0015): true, the database and the filestore;
   * false, the database only (`database.dump` alone). Scheduled backups and
   * a removal's final one hold both.
   */
  @Column({ default: true })
  filestore: boolean;

  // What the instance ran when the backup was queued (decision 0015, point 9).
  // Null for backups from before it; the migration filled the version of
  // those whose run reported it.

  @Column({ name: 'odoo_version', type: 'varchar', length: 8, nullable: true })
  odooVersion: OdooVersion | null;

  /** Its repositories, in addons path order. Null: nothing was recorded. */
  @Column({ type: 'jsonb', nullable: true })
  repositories: BackupRepository[] | null;

  /**
   * Its own odoo.conf lines, encrypted with SecretBox as the instance's are.
   * Null without any. Never selected unless asked for, never in a response.
   */
  @Column({ name: 'odoo_conf', type: 'text', nullable: true, select: false })
  odooConf: string | null;

  /** Its own requirements.txt. Null without one. */
  @Column({ type: 'text', nullable: true })
  requirements: string | null;

  /** The size of <key>/odoo.zip, Odoo's own zip, once a backup_export run built it. */
  @Column({ name: 'zip_bytes', type: 'bigint', nullable: true })
  zipBytes: string | null;

  /** Its latest backup_export run, while it is queued or running and after. */
  @Column({ name: 'export_run_id', type: 'uuid', nullable: true })
  exportRunId: string | null;

  @ManyToOne(() => Run, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'export_run_id' })
  exportRun: Relation<Run> | null;

  @Column({ type: 'varchar', length: 16, default: 'queued' })
  status: BackupStatus;

  @Column({ name: 'run_id', type: 'uuid', nullable: true })
  runId: string | null;

  @ManyToOne(() => Run, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'run_id' })
  run: Relation<Run> | null;

  @Column({ name: 'database_bytes', type: 'bigint', nullable: true })
  databaseBytes: string | null;

  @Column({ name: 'filestore_bytes', type: 'bigint', nullable: true })
  filestoreBytes: string | null;

  @Column({ name: 'created_by', type: 'uuid', nullable: true })
  createdBy: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'created_by' })
  creator: Relation<User> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

/**
 * A backup restored into an instance (T-121), recorded with its run so the
 * instance's History lists it. Goes with the instance, as its updates do.
 */
@Entity('restores')
@Index(['instanceId', 'createdAt'])
export class Restore {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'instance_id', type: 'varchar', length: 8 })
  instanceId: string;

  @ManyToOne(() => Instance, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'instance_id' })
  instance: Relation<Instance>;

  /** Null once the backup is deleted: the restore still shows, without it. */
  @Column({ name: 'backup_id', type: 'uuid', nullable: true })
  backupId: string | null;

  @ManyToOne(() => Backup, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'backup_id' })
  backup: Relation<Backup> | null;

  /** Its instance_restore run: status, log, times. */
  @Column({ name: 'run_id', type: 'uuid' })
  runId: string;

  @ManyToOne(() => Run, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'run_id' })
  run: Relation<Run>;

  @Column({ name: 'created_by', type: 'uuid', nullable: true })
  createdBy: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'created_by' })
  creator: Relation<User> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
