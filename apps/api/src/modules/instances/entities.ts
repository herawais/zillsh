import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  type Relation,
  Unique,
} from 'typeorm';
import { Backup, BackupStorage } from '../backups/entities.js';
import { Run, Server } from '../servers/entities.js';
import { Team } from '../teams/entities.js';
import { User } from '../users/user.entity.js';

export const ODOO_VERSIONS = ['16.0', '17.0', '18.0', '19.0'] as const;
export type OdooVersion = (typeof ODOO_VERSIONS)[number];

/**
 * `stopped` (T-089): Stop shut its Odoo down and disabled its unit, and its
 * site answers Zillsh's 503 page, until Start.
 */
export const INSTANCE_STATUSES = [
  'creating',
  'updating',
  'running',
  'stopped',
  'failed',
  'removing',
] as const;
export type InstanceStatus = (typeof INSTANCE_STATUSES)[number];

export const REPOSITORY_KINDS = ['addons', 'enterprise'] as const;
export type RepositoryKind = (typeof REPOSITORY_KINDS)[number];

export const UPDATE_TRIGGERS = [
  'create',
  'manual',
  'push',
  'repository',
  'copy',
  'domain',
  'production',
] as const;
export type UpdateTrigger = (typeof UPDATE_TRIGGERS)[number];

/** What an update upgrades: nothing, everything, or these modules. */
export type Upgrade = 'none' | 'all' | string[];

/**
 * What an update does to the database, chosen when it is queued
 * (playbook-contract.md). `restore`: a new instance's database and filestore
 * from a backup (decision 0015), until one succeeded.
 */
export const DATABASE_MODES = ['create', 'keep', 'copy', 'restore'] as const;
export type DatabaseMode = (typeof DATABASE_MODES)[number];

/**
 * What runs of an instance in the cluster (T-133): its release, on its
 * volume, and what the next build needs to make the same one again. Written
 * by the engine alone, when it stops Odoo for a new release.
 */
export interface ClusterState {
  /** The archive's name, and the processor it runs on. */
  release: string;
  arch: 'amd64' | 'arm64';
  /** The instance's own requirements.txt it was built with. */
  requirements: string;
  /** Odoo's commit: the first build's, kept. */
  odooCommit: string;
  /** The git hosts' keys, accepted on first contact and checked from then on. */
  knownHosts: string;
  /** Each at the commit it holds. */
  repositories: {
    id: string;
    url: string;
    branch: string;
    commit: string;
    kind: RepositoryKind;
  }[];
}

/** One Odoo installation on a server, or in the cluster. Its id names everything there (server-layout.md). */
@Entity('instances')
@Index(['teamId', 'name'], { unique: true })
@Index(['serverId', 'httpPort'], { unique: true })
export class Instance {
  /** 8 lowercase letters and digits. */
  @PrimaryColumn({ type: 'varchar', length: 8 })
  id: string;

  @Column({ name: 'team_id' })
  teamId: string;

  // RESTRICT: a team cannot be deleted while it has instances.
  @ManyToOne(() => Team, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'team_id' })
  team: Relation<Team>;

  /** Unique in the team, never changed. */
  @Column({ type: 'varchar', length: 32 })
  name: string;

  @Column({ name: 'server_id' })
  serverId: string;

  // RESTRICT: a server cannot be deleted while it hosts instances.
  @ManyToOne(() => Server, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'server_id' })
  server: Relation<Server>;

  @Column({ name: 'odoo_version', type: 'varchar', length: 8 })
  odooVersion: OdooVersion;

  /** The main domain when it isn't <name>.<team base domain>, else null. */
  @Column({ type: 'varchar', length: 253, nullable: true })
  domain: string | null;

  /** The main domain's name (T-084), kept in step with it. Unique across Zillsh. */
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 253 })
  hostname: string;

  @Column({ default: false })
  production: boolean;

  /** The database's language, country and demo data, kept for a create that must run again. */
  @Column({ type: 'varchar', length: 16, default: 'en_US' })
  language: string;

  @Column({ type: 'varchar', length: 2, default: '' })
  country: string;

  @Column({ default: false })
  demo: boolean;

  @Column({ type: 'varchar', length: 16, default: 'creating' })
  status: InstanceStatus;

  /** Both null in the cluster, where each pod has an address of its own. */
  @Column({ name: 'http_port', type: 'int', nullable: true })
  httpPort: number | null;

  @Column({ name: 'gevent_port', type: 'int', nullable: true })
  geventPort: number | null;

  /** In the cluster: the size asked for its volume, in GB. Null on a server. */
  @Column({ name: 'volume_gb', type: 'int', nullable: true })
  volumeGb: number | null;

  /** In the cluster: what runs. Null on a server, and before a first build. */
  @Column({ type: 'jsonb', nullable: true })
  cluster: ClusterState | null;

  /**
   * In the cluster: its database, and so its filestore, once a restore, a copy
   * or a backup it started from filled a new one (T-137). Null: `zill_<id>`,
   * as always on a server. Read it with `databaseOf` (rules.ts).
   */
  @Column({
    name: 'database_name',
    type: 'varchar',
    length: 63,
    nullable: true,
  })
  databaseName: string | null;

  /** The latest successful update. Null until one created the database. */
  @Column({ name: 'current_update_id', type: 'uuid', nullable: true })
  currentUpdateId: string | null;

  /** Zillsh's lines of odoo.conf, masked, as the last successful run reported them. */
  @Column({ name: 'managed_conf', type: 'text', nullable: true })
  managedConf: string | null;

  /**
   * Whether its odoo.conf has the login lines and Odoo answered with them
   * (M22): the login_ready of the last deploy or configure that wrote it.
   * False for a new instance until its first deploy, and after a failed
   * deploy or removal; a failed configure leaves it, as the playbook puts
   * the previous odoo.conf back.
   */
  @Column({ name: 'login_ready', default: false })
  loginReady: boolean;

  /**
   * The latest instance_remove run, so a restart that interrupts it can set
   * the instance back to `failed` (stale-runs). No foreign key, like runs'
   * other readers.
   */
  @Column({ name: 'removal_run_id', type: 'uuid', nullable: true })
  removalRunId: string | null;

  /**
   * The latest restart's instance_configure run (T-071), or since T-089 the
   * latest Stop's instance_stop or Start's instance_start run: one at a time,
   * so it counts as something running on the instance. No foreign key, as
   * above.
   */
  @Column({ name: 'restart_run_id', type: 'uuid', nullable: true })
  restartRunId: string | null;

  /**
   * The latest instance_domains run (T-084), so it counts as something
   * running on the instance, and its outcome shows beside the domains. No
   * foreign key, as above.
   */
  @Column({ name: 'domains_run_id', type: 'uuid', nullable: true })
  domainsRunId: string | null;

  /** The backup storage it picked (T-093). Null: it follows the team's default. */
  @Column({ name: 'backup_storage_id', type: 'uuid', nullable: true })
  backupStorageId: string | null;

  // NO ACTION: a storage that instances pick is never removed.
  @ManyToOne(() => BackupStorage)
  @JoinColumn({ name: 'backup_storage_id' })
  backupStorage: Relation<BackupStorage> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

/** A git repository attached to an instance. Its id names its checkout and key on the server. */
@Entity('repositories')
// Deferred, so a reorder can swap positions within one transaction.
@Unique('UQ_repositories_position', ['instanceId', 'position'], {
  deferrable: 'INITIALLY DEFERRED',
})
// At most one Enterprise repository per instance, enforced by Postgres.
@Index('UQ_repositories_one_enterprise', ['instanceId'], {
  unique: true,
  where: "kind = 'enterprise'",
})
export class Repository {
  /** 8 lowercase letters and digits, unique across Zillsh. */
  @PrimaryColumn({ type: 'varchar', length: 8 })
  id: string;

  @Column({ name: 'instance_id', type: 'varchar', length: 8 })
  instanceId: string;

  @ManyToOne(() => Instance, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'instance_id' })
  instance: Relation<Instance>;

  /** 1, 2, … among the Addons repositories. Null for the Enterprise one, which comes last. */
  @Column({ type: 'int', nullable: true })
  position: number | null;

  @Column({ type: 'varchar', length: 16 })
  kind: RepositoryKind;

  @Column({ type: 'varchar', length: 300 })
  url: string;

  @Column({ type: 'varchar', length: 200 })
  branch: string;

  @Column({ name: 'deploy_public_key' })
  deployPublicKey: string;

  /** Encrypted with SecretBox. Never returned by the API. */
  @Column({ name: 'deploy_private_key', type: 'text' })
  deployPrivateKey: string;

  /** Encrypted with SecretBox. Shown to owners and admins. */
  @Column({ name: 'webhook_secret', type: 'text' })
  webhookSecret: string;

  @Column({ name: 'update_on_push' })
  updateOnPush: boolean;

  /**
   * The team's submodule keys it chose (decision 0018): its runs get these
   * and no other. No foreign key: deleting a key takes it from here.
   */
  @Column({
    name: 'submodule_key_ids',
    type: 'uuid',
    array: true,
    default: () => "'{}'",
  })
  submoduleKeyIds: string[];

  /** What the last update that included it deployed. */
  @Column({
    name: 'deployed_commit',
    type: 'varchar',
    length: 40,
    nullable: true,
  })
  deployedCommit: string | null;

  @Column({
    name: 'deployed_message',
    type: 'varchar',
    length: 500,
    nullable: true,
  })
  deployedMessage: string | null;

  @Column({ name: 'deployed_at', type: 'timestamptz', nullable: true })
  deployedAt: Date | null;

  /**
   * The commit the next update brings it to; null means its branch's head.
   * Each update that deploys it pins it to the deployed commit, so updates
   * that move other repositories leave it where it is.
   */
  @Column({ type: 'varchar', length: 40, nullable: true })
  target: string | null;

  /** Its requirements.txt at the last update that included it: the repository's text, NUL removed. */
  @Column({ type: 'text', nullable: true })
  requirements: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

/** What an update deployed of one repository. */
export interface UpdateRepository {
  id: string;
  name: string;
  branch: string;
  /** Empty for the branch's head until the run reports the commit. */
  commit: string;
  commitMessage: string | null;
}

/** A module found in more than one repository: the first id's copy is loaded. */
export interface Duplicate {
  module: string;
  repositories: string[];
}

/** One pull-and-restart of an instance. Its status and log are its run's. */
@Entity('updates')
@Index(['instanceId', 'createdAt'])
export class Update {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'instance_id', type: 'varchar', length: 8 })
  instanceId: string;

  @ManyToOne(() => Instance, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'instance_id' })
  instance: Relation<Instance>;

  @Column({ name: 'run_id' })
  runId: string;

  @ManyToOne(() => Run, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'run_id' })
  run: Relation<Run>;

  @Column({ type: 'varchar', length: 16 })
  trigger: UpdateTrigger;

  @Column({ type: 'jsonb' })
  upgrade: Upgrade;

  @Column({ type: 'varchar', length: 8 })
  database: DatabaseMode;

  /**
   * Update now (and "Deploy it", and creating the database): every repository
   * to its branch's head, whatever the targets. Otherwise each goes to its target.
   */
  @Column({ name: 'to_heads', default: false })
  toHeads: boolean;

  /** For a copy: the source instance. No foreign key, so it outlives the source. */
  @Column({
    name: 'copy_from_id',
    type: 'varchar',
    length: 8,
    nullable: true,
  })
  copyFromId: string | null;

  /** For a restore: the backup it restores. Null once that backup is deleted. */
  @Column({ name: 'backup_id', type: 'uuid', nullable: true })
  backupId: string | null;

  @ManyToOne(() => Backup, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'backup_id' })
  backup: Relation<Backup> | null;

  /** Set when the run starts, then filled with the commits the run reports. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  repositories: UpdateRepository[];

  @Column({ type: 'jsonb', default: () => "'[]'" })
  duplicates: Duplicate[];

  @Column({
    name: 'skipped_upgrades',
    type: 'jsonb',
    default: () => "'[]'",
  })
  skippedUpgrades: string[];

  @Column({ name: 'created_by', type: 'uuid', nullable: true })
  createdBy: string | null;

  /**
   * For an update that creates the database: the `admin` password, encrypted,
   * until its run ends (then null, whatever the outcome). Never selected
   * unless asked for, never in a job payload, a log or a response.
   */
  @Column({
    name: 'admin_password',
    type: 'text',
    nullable: true,
    select: false,
  })
  adminPassword: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'created_by' })
  creator: Relation<User> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

/** An instance's two settings files: its own lines of odoo.conf, and its requirements.txt. */
export const SETTINGS_KINDS = ['odoo_conf', 'requirements'] as const;
export type SettingsKind = (typeof SETTINGS_KINDS)[number];

export const SETTINGS_STATUSES = ['pending', 'applied', 'failed'] as const;
export type SettingsStatus = (typeof SETTINGS_STATUSES)[number];

/**
 * One version of a settings file. Saving stores a `pending` version and the
 * instance_configure run that applies it; the run makes it `applied` or
 * `failed`. The current file is the latest `applied` version of its kind.
 */
@Entity('settings_versions')
@Index(['instanceId', 'kind', 'createdAt'])
export class SettingsVersion {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'instance_id', type: 'varchar', length: 8 })
  instanceId: string;

  @ManyToOne(() => Instance, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'instance_id' })
  instance: Relation<Instance>;

  @Column({ type: 'varchar', length: 16 })
  kind: SettingsKind;

  /** The whole file. `odoo_conf`: encrypted with SecretBox. `requirements`: plain. */
  @Column({ type: 'text' })
  text: string;

  @Column({ type: 'varchar', length: 16 })
  status: SettingsStatus;

  /** The instance_configure run that applies it. */
  @Column({ name: 'run_id', type: 'uuid', nullable: true })
  runId: string | null;

  @ManyToOne(() => Run, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'run_id' })
  run: Relation<Run> | null;

  /** Why its run failed: the playbook's message. */
  @Column({ type: 'text', nullable: true })
  error: string | null;

  @Column({ name: 'created_by', type: 'uuid', nullable: true })
  createdBy: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'created_by' })
  creator: Relation<User> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

/** A domain's certificate, as the last deploy or domains run reported it (playbook-contract.md, Domains). */
export const CERTIFICATE_STATES = ['none', 'issued', 'failed'] as const;
export type CertificateState = (typeof CERTIFICATE_STATES)[number];

/**
 * How Let's Encrypt checks a domain (playbook-contract.md, Domains): over
 * HTTP, or through its zone's DNS at Cloudflare with the team's token
 * (decision 0012, M21).
 */
export const CHALLENGES = ['http', 'cloudflare'] as const;
export type Challenge = (typeof CHALLENGES)[number];

/** What Check DNS found (decision 0009, point 9; decision 0012, M21). */
export const CHECK_RESULTS = [
  'points_here',
  'behind_cloudflare',
  'elsewhere',
  'not_found',
  'private',
  'error',
] as const;
export type CheckResult = (typeof CHECK_RESULTS)[number];

export interface DomainCheck {
  result: CheckResult;
  /** The addresses DNS gave; empty for `not_found` and `private`, and when DNS didn't answer. */
  addresses: string[];
  /** One plain line: what answered instead, or what went wrong. Null for `points_here` and `not_found`. */
  message: string | null;
  /** Every address DNS gave is Cloudflare's: the domain is behind its proxy. Absent from checks stored before M21. */
  proxied?: boolean;
  /** With `behind_cloudflare`: what to do. Absent from checks stored before M21. */
  hint?: string | null;
}

/**
 * One of an instance's domains (T-084). Exactly one is the main domain, whose
 * name is the instance's hostname. Each has its own certificate.
 */
@Entity('instance_domains')
// One main domain per instance, enforced by Postgres.
@Index('UQ_instance_domains_main', ['instanceId'], {
  unique: true,
  where: 'main',
})
@Check('CHK_instance_domains_main_serves', 'NOT (main AND redirect)')
export class Domain {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'instance_id', type: 'varchar', length: 8 })
  instanceId: string;

  @ManyToOne(() => Instance, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'instance_id' })
  instance: Relation<Instance>;

  /** Lower-case, unique across Zillsh. */
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 253 })
  name: string;

  @Column({ default: false })
  main: boolean;

  /** True: a 301 to the main domain. The main domain always serves. */
  @Column({ default: false })
  redirect: boolean;

  @Column({ type: 'varchar', length: 16, default: 'none' })
  certificate: CertificateState;

  /** From the last run, then from the daily probe: what the domain serves. */
  @Column({
    name: 'certificate_expires_at',
    type: 'timestamptz',
    nullable: true,
  })
  certificateExpiresAt: Date | null;

  /** certbot's first meaningful line: a failure, or a renewal that failed beside `issued`. */
  @Column({ name: 'certificate_error', type: 'text', nullable: true })
  certificateError: string | null;

  /**
   * How its certificate was proven, when certbot last got or renewed it.
   * Null without a certificate. A `cloudflare` one is renewed by Zillsh
   * itself, whatever the domain's challenge is now (T-104).
   */
  @Column({
    name: 'certificate_challenge',
    type: 'varchar',
    length: 16,
    nullable: true,
  })
  certificateChallenge: Challenge | null;

  /** The expiry `certificate_expiring` was last raised for: once per domain until it moves later. */
  @Column({ name: 'expiry_warned_for', type: 'timestamptz', nullable: true })
  expiryWarnedFor: Date | null;

  /** The last Check DNS. */
  @Column({ type: 'jsonb', nullable: true })
  check: DomainCheck | null;

  @Column({ name: 'checked_at', type: 'timestamptz', nullable: true })
  checkedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

/**
 * One day's reading of an instance's sizes (T-089): its database's
 * (`pg_database_size`) and its filestore's (`du -sb`), in bytes. Read once a
 * day over SSH; one row per instance and UTC day, kept 90 days.
 */
@Entity('instance_sizes')
export class InstanceSize {
  @PrimaryColumn({ name: 'instance_id', type: 'varchar', length: 8 })
  instanceId: string;

  @ManyToOne(() => Instance, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'instance_id' })
  instance: Relation<Instance>;

  /** The reading's day, in UTC: `YYYY-MM-DD`. */
  @PrimaryColumn({ type: 'date' })
  day: string;

  @Column({ name: 'database_bytes', type: 'bigint' })
  databaseBytes: string;

  @Column({ name: 'filestore_bytes', type: 'bigint' })
  filestoreBytes: string;

  /** When it was read: a second reading the same day replaces the first. */
  @Column({ name: 'read_at', type: 'timestamptz' })
  readAt: Date;
}
