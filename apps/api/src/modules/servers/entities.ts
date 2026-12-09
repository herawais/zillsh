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
} from 'typeorm';
import { Team } from '../teams/entities.js';
import { User } from '../users/user.entity.js';

export type ServerStatus =
  'new' | 'bootstrapping' | 'ready' | 'unreachable' | 'failed';
export type RunStatus = 'queued' | 'running' | 'success' | 'failed';
export const ACTIVE_RUN: RunStatus[] = ['queued', 'running'];

@Entity('servers')
// The machine Zillsh runs on is managed by one team at a time.
@Index('UQ_servers_this_server', ['thisServer'], {
  unique: true,
  where: 'this_server',
})
export class Server {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'team_id' })
  teamId: string;

  // RESTRICT: a team cannot be deleted while it still has servers.
  @ManyToOne(() => Team, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'team_id' })
  team: Relation<Team>;

  @Column()
  name: string;

  @Column()
  host: string;

  @Column({ type: 'int', default: 22 })
  port: number;

  @Column({ name: 'ssh_user' })
  sshUser: string;

  /** Encrypted with SecretBox. Never returned by the API. */
  @Column({ name: 'private_key', type: 'text' })
  privateKey: string;

  @Column({ name: 'public_key' })
  publicKey: string;

  /** The trusted host key, once the user confirmed its fingerprint. */
  @Column({ name: 'host_key', type: 'text', nullable: true })
  hostKey: string | null;

  /** Offered by the server at the last scan, not yet trusted. */
  @Column({ name: 'scanned_host_key', type: 'text', nullable: true })
  scannedHostKey: string | null;

  @Column({ type: 'varchar', length: 16, default: 'new' })
  status: ServerStatus;

  /** The machine Zillsh runs on, added from its ThisServerKey. */
  @Column({ name: 'this_server', default: false })
  thisServer: boolean;

  /** What server_bootstrap reported, as the playbook wrote it. */
  @Column({ type: 'jsonb', nullable: true })
  facts: Record<string, unknown> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

/**
 * Access to the machine Zillsh runs on, prepared by the installer with
 * `node dist/cli.js this-server-key`: a single row. A team that adds this
 * server gets a Server with a copy of it.
 */
@Entity('this_server_key')
@Check('"id" = 1')
export class ThisServerKey {
  @PrimaryColumn({ type: 'smallint', default: 1 })
  id: number;

  @Column({ name: 'ssh_user' })
  sshUser: string;

  @Column({ type: 'int', default: 22 })
  port: number;

  /** Encrypted with SecretBox. Never returned by the API. */
  @Column({ name: 'private_key', type: 'text' })
  privateKey: string;

  @Column({ name: 'public_key' })
  publicKey: string;

  /** This machine's own host key, which the installer read as root: trusted. */
  @Column({ name: 'host_key', type: 'text' })
  hostKey: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

/** One playbook execution against a server. */
@Entity('runs')
@Index(['serverId', 'createdAt'])
export class Run {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'server_id' })
  serverId: string;

  @ManyToOne(() => Server, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'server_id' })
  server: Relation<Server>;

  @Column()
  playbook: string;

  @Column({ type: 'varchar', length: 16, default: 'queued' })
  status: RunStatus;

  @Column({ type: 'text', default: '' })
  log: string;

  @Column({ type: 'jsonb', nullable: true })
  result: Record<string, unknown> | null;

  @Column({ name: 'created_by', type: 'uuid', nullable: true })
  createdBy: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'created_by' })
  creator: Relation<User> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @Column({ name: 'started_at', type: 'timestamptz', nullable: true })
  startedAt: Date | null;

  @Column({ name: 'finished_at', type: 'timestamptz', nullable: true })
  finishedAt: Date | null;
}
