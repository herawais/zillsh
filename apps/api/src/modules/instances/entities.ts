import {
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
import { Run, Server } from '../servers/entities.js';
import { Team } from '../teams/entities.js';
import { User } from '../users/user.entity.js';

export const ODOO_VERSIONS = ['16.0', '17.0', '18.0', '19.0'] as const;
export type OdooVersion = (typeof ODOO_VERSIONS)[number];

export const INSTANCE_STATUSES = [
  'creating',
  'updating',
  'running',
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

/** What an update does to the database, chosen when it is queued (playbook-contract.md). */
export const DATABASE_MODES = ['create', 'keep', 'copy'] as const;
export type DatabaseMode = (typeof DATABASE_MODES)[number];

/** One Odoo installation on a server. Its id names everything there (server-layout.md). */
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

  /** Its own host name, or null for <name>.<team base domain>. */
  @Column({ type: 'varchar', length: 253, nullable: true })
  domain: string | null;

  /** The domain, or the default host name when the instance got it. Unique across Zillsh. */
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

  @Column({ name: 'http_port', type: 'int' })
  httpPort: number;

  @Column({ name: 'gevent_port', type: 'int' })
  geventPort: number;

  /** The latest successful update. Null until one created the database. */
  @Column({ name: 'current_update_id', type: 'uuid', nullable: true })
  currentUpdateId: string | null;

  /** Zillsh's lines of odoo.conf, masked, as the last successful run reported them. */
  @Column({ name: 'managed_conf', type: 'text', nullable: true })
  managedConf: string | null;

  /**
   * The latest instance_remove run, so a restart that interrupts it can set
   * the instance back to `failed` (stale-runs). No foreign key, like runs'
   * other readers.
   */
  @Column({ name: 'removal_run_id', type: 'uuid', nullable: true })
  removalRunId: string | null;

  /**
   * The latest restart's instance_configure run (T-071), so a restart counts
   * as something running on the instance. No foreign key, as above.
   */
  @Column({ name: 'restart_run_id', type: 'uuid', nullable: true })
  restartRunId: string | null;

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
