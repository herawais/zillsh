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

  /** For example run_failed, server_unreachable, disk_high. */
  @Column({ type: 'varchar', length: 32 })
  kind: string;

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
