import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToOne,
  PrimaryColumn,
  PrimaryGeneratedColumn,
  type Relation,
} from 'typeorm';
import { Run, Server } from '../servers/entities.js';
import { Team } from '../teams/entities.js';
import { User } from '../users/user.entity.js';
import type { InstanceSettings } from './instance-settings.js';

export const ODOO_VERSIONS = ['16.0', '17.0', '18.0', '19.0'] as const;
export type OdooVersion = (typeof ODOO_VERSIONS)[number];
export type Stage = 'development' | 'staging' | 'production';
export type InstanceStatus = 'deploying' | 'running' | 'failed' | 'removing';

@Entity('projects')
@Index(['teamId', 'slug'], { unique: true })
export class Project {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'team_id' })
  teamId: string;

  // RESTRICT: a team cannot be deleted while it has projects.
  @ManyToOne(() => Team, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'team_id' })
  team: Relation<Team>;

  @Column()
  name: string;

  @Column()
  slug: string;

  @Column({ name: 'git_url' })
  gitUrl: string;

  @Column({ name: 'odoo_version', type: 'varchar', length: 8 })
  odooVersion: OdooVersion;

  @Column({ name: 'server_id' })
  serverId: string;

  // RESTRICT: a server cannot be deleted while projects deploy to it.
  @ManyToOne(() => Server, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'server_id' })
  server: Relation<Server>;

  @Column({ name: 'deploy_public_key' })
  deployPublicKey: string;

  /** Encrypted with SecretBox. Never returned by the API. */
  @Column({ name: 'deploy_private_key', type: 'text' })
  deployPrivateKey: string;

  /** Encrypted with SecretBox. Returned once, when the project is created. */
  @Column({ name: 'webhook_secret', type: 'text' })
  webhookSecret: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

@Entity('branches')
@Index(['projectId', 'name'], { unique: true })
// At most one production branch per project, enforced by Postgres.
@Index('UQ_branches_one_production', ['projectId'], {
  unique: true,
  where: "stage = 'production'",
})
export class Branch {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'project_id' })
  projectId: string;

  @ManyToOne(() => Project, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'project_id' })
  project: Relation<Project>;

  @Column()
  name: string;

  @Column({ type: 'varchar', length: 16, default: 'development' })
  stage: Stage;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

/** The running Odoo process for a branch. Its id names everything on the server. */
@Entity('instances')
@Index(['serverId', 'httpPort'], { unique: true })
export class Instance {
  /** 8 lowercase letters and digits (server-layout.md). */
  @PrimaryColumn({ type: 'varchar', length: 8 })
  id: string;

  @Column({ name: 'branch_id', unique: true })
  branchId: string;

  @OneToOne(() => Branch, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'branch_id' })
  branch: Relation<Branch>;

  @Column({ name: 'server_id' })
  serverId: string;

  // RESTRICT: a server cannot be deleted while it hosts instances.
  @ManyToOne(() => Server, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'server_id' })
  server: Relation<Server>;

  @Column({ name: 'http_port', type: 'int' })
  httpPort: number;

  @Column({ name: 'gevent_port', type: 'int' })
  geventPort: number;

  @Column()
  hostname: string;

  @Column({ type: 'varchar', length: 16, default: 'deploying' })
  status: InstanceStatus;

  @Column({ name: 'current_build_id', type: 'uuid', nullable: true })
  currentBuildId: string | null;

  /** Extra odoo.conf options, as the last successful run applied them (T-061). */
  @Column({
    name: 'odoo_options',
    type: 'jsonb',
    default: () => "'{}'::jsonb",
  })
  odooOptions: Record<string, string>;

  /** Extra Python packages, as the last successful run applied them. */
  @Column({
    name: 'python_packages',
    type: 'jsonb',
    default: () => "'[]'::jsonb",
  })
  pythonPackages: string[];

  /** Settings that the settings run is applying; null when none is. */
  @Column({ name: 'pending_settings', type: 'jsonb', nullable: true })
  pendingSettings: InstanceSettings | null;

  /** The latest instance_configure run: the one applying pendingSettings, or the last one that did. */
  @Column({ name: 'settings_run_id', type: 'uuid', nullable: true })
  settingsRunId: string | null;

  @ManyToOne(() => Run, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'settings_run_id' })
  settingsRun: Relation<Run> | null;

  /** The repository's requirements.txt, from the last successful deploy; null before one. */
  @Column({ type: 'text', nullable: true })
  requirements: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

/** One attempt to deploy a commit of a branch. Its status and log are its run's. */
@Entity('builds')
@Index(['branchId', 'createdAt'])
export class Build {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'branch_id' })
  branchId: string;

  @ManyToOne(() => Branch, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'branch_id' })
  branch: Relation<Branch>;

  @Column({ name: 'run_id' })
  runId: string;

  @ManyToOne(() => Run, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'run_id' })
  run: Relation<Run>;

  /** From the push, or reported by the playbook once deployed. */
  @Column({ type: 'varchar', length: 64, nullable: true })
  commit: string | null;

  @Column({
    name: 'commit_message',
    type: 'varchar',
    length: 500,
    nullable: true,
  })
  commitMessage: string | null;

  @Column({ type: 'varchar', length: 16 })
  trigger: 'push' | 'manual';

  @Column({ name: 'created_by', type: 'uuid', nullable: true })
  createdBy: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'created_by' })
  creator: Relation<User> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
