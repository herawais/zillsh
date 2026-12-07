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
import { Instance, Project } from '../projects/entities.js';
import { Run } from '../servers/entities.js';
import { Team } from '../teams/entities.js';
import { User } from '../users/user.entity.js';

/** One per team: where its backups go, and how many it keeps. */
@Entity('backup_storages')
export class BackupStorage {
  @PrimaryColumn({ name: 'team_id', type: 'uuid' })
  teamId: string;

  @OneToOne(() => Team, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'team_id' })
  team: Relation<Team>;

  @Column()
  endpoint: string;

  @Column()
  region: string;

  @Column()
  bucket: string;

  @Column({ default: '' })
  prefix: string;

  @Column({ name: 'access_key' })
  accessKey: string;

  /** Encrypted with SecretBox. Never returned by the API. */
  @Column({ name: 'secret_key', type: 'text' })
  secretKey: string;

  @Column({ name: 'keep_daily', type: 'int', default: 7 })
  keepDaily: number;

  @Column({ name: 'keep_weekly', type: 'int', default: 4 })
  keepWeekly: number;

  @Column({ name: 'keep_monthly', type: 'int', default: 3 })
  keepMonthly: number;
}

export type BackupStatus = 'queued' | 'running' | 'success' | 'failed';

/** A copy of an instance's database and filestore in the team's storage. */
@Entity('backups')
@Index(['instanceId', 'createdAt'])
export class Backup {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'team_id' })
  teamId: string;

  @ManyToOne(() => Team, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'team_id' })
  team: Relation<Team>;

  /** Null once the instance is removed; its id and host name are kept below. */
  @Column({ name: 'instance_id', type: 'varchar', length: 8, nullable: true })
  instanceId: string | null;

  @ManyToOne(() => Instance, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'instance_id' })
  instance: Relation<Instance> | null;

  @Column({ name: 'source_instance_id', type: 'varchar', length: 8 })
  sourceInstanceId: string;

  @Column({ name: 'source_hostname' })
  sourceHostname: string;

  @Column({ name: 'project_id', type: 'uuid', nullable: true })
  projectId: string | null;

  @ManyToOne(() => Project, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'project_id' })
  project: Relation<Project> | null;

  @Column({ type: 'varchar', length: 16 })
  kind: 'scheduled' | 'manual';

  /** The objects are <key>/database.dump and <key>/filestore.tar.gz. */
  @Column()
  key: string;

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
