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
} from 'typeorm';
import { Server } from '../servers/entities.js';
import { Team } from '../teams/entities.js';
import { User } from '../users/user.entity.js';

export type Severity = 'info' | 'warning' | 'critical' | 'resolved';
export type AlertKind = 'unreachable' | 'disk' | 'memory';

/** Something the team should know. Read state is per user. */
@Entity('notifications')
@Index(['teamId', 'createdAt'])
export class Notification {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'team_id' })
  teamId: string;

  @ManyToOne(() => Team, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'team_id' })
  team: Relation<Team>;

  /** For example update_failed, server_unreachable, disk_high (events.ts). Older rows may be run_failed. */
  @Column({ type: 'varchar', length: 32 })
  kind: string;

  /** The instance it is about, if any. No foreign key, so it outlives the instance. */
  @Column({ name: 'instance_id', type: 'varchar', length: 8, nullable: true })
  instanceId: string | null;

  @Column({ type: 'varchar', length: 16 })
  severity: Severity;

  @Column({ type: 'varchar', length: 500 })
  message: string;

  /** A dashboard path, for example /teams/<id>/servers/<id>. */
  @Column({ type: 'varchar', length: 300, nullable: true })
  link: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

@Entity('notification_reads')
export class NotificationRead {
  @PrimaryColumn({ name: 'notification_id', type: 'uuid' })
  notificationId: string;

  @PrimaryColumn({ name: 'user_id', type: 'uuid' })
  userId: string;

  @ManyToOne(() => Notification, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'notification_id' })
  notification: Relation<Notification>;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: Relation<User>;
}

export type DestinationType = 'slack' | 'webhook';

/** Where a team's notifications are sent, with the events it takes. At most 10 per team. */
@Entity('destinations')
@Index(['teamId', 'name'], { unique: true })
export class Destination {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'team_id' })
  teamId: string;

  @ManyToOne(() => Team, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'team_id' })
  team: Relation<Team>;

  @Column({ type: 'varchar', length: 60 })
  name: string;

  @Column({ type: 'varchar', length: 16 })
  type: DestinationType;

  /** Encrypted with SecretBox. Never returned after saving. */
  @Column({ type: 'text' })
  url: string;

  /** Shown in place of the URL: scheme, host and its last 4 characters. */
  @Column({ name: 'url_hint', type: 'varchar', length: 300 })
  urlHint: string;

  /** `webhook` only: signs bodies. Encrypted with SecretBox; shown once, when created. */
  @Column({ type: 'text', nullable: true })
  secret: string | null;

  /** Kinds from events.ts, plus `server_problems`. Never empty. */
  @Column({ type: 'text', array: true })
  events: string[];

  /** Events about an instance pass only if it has Production on. Server events always pass. */
  @Column({ name: 'production_only', default: false })
  productionOnly: boolean;

  @Column({ name: 'last_success_at', type: 'timestamptz', nullable: true })
  lastSuccessAt: Date | null;

  /** When a delivery last failed after all its retries, or a test failed. */
  @Column({ name: 'last_failure_at', type: 'timestamptz', nullable: true })
  lastFailureAt: Date | null;

  /** Why, in a few words. Never the URL, its query string or a response body. */
  @Column({ name: 'last_error', type: 'varchar', length: 200, nullable: true })
  lastError: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

/** An open problem on a server: raised once, not repeated until resolved. */
@Entity('alerts')
// One open alert per server and kind, enforced by Postgres.
@Index('UQ_alerts_open', ['serverId', 'kind'], {
  unique: true,
  where: 'resolved_at IS NULL',
})
export class Alert {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'server_id' })
  serverId: string;

  @ManyToOne(() => Server, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'server_id' })
  server: Relation<Server>;

  @Column({ type: 'varchar', length: 16 })
  kind: AlertKind;

  @CreateDateColumn({ name: 'opened_at', type: 'timestamptz' })
  openedAt: Date;

  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true })
  resolvedAt: Date | null;
}
