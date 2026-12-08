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
import { Project } from '../projects/entities.js';
import { Server } from '../servers/entities.js';
import { Team } from '../teams/entities.js';
import { User } from '../users/user.entity.js';
import type { ActivityKind } from './kinds.js';

/**
 * One thing that happened, worth showing a person. Its id grows with every
 * row and is the live stream's event id. Kept 90 days.
 */
@Entity('activities')
@Index(['teamId', 'id'])
@Index(['instanceId', 'id'])
@Index(['relatedInstanceId', 'id'])
@Index(['projectId', 'id'])
@Index(['serverId', 'id'])
export class Activity {
  @PrimaryGeneratedColumn('identity', {
    type: 'bigint',
    generatedIdentity: 'ALWAYS',
  })
  id: string;

  @Column({ name: 'team_id' })
  teamId: string;

  @ManyToOne(() => Team, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'team_id' })
  team: Relation<Team>;

  @Column({ type: 'varchar', length: 32 })
  kind: ActivityKind;

  @Column({ name: 'project_id', type: 'uuid', nullable: true })
  projectId: string | null;

  @ManyToOne(() => Project, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'project_id' })
  project: Relation<Project> | null;

  @Column({ type: 'varchar', length: 200, nullable: true })
  branch: string | null;

  /** No foreign key, so the history outlives the instance. */
  @Column({ name: 'instance_id', type: 'varchar', length: 8, nullable: true })
  instanceId: string | null;

  /** Another instance the event touched: production, for a staging build that copied it. */
  @Column({
    name: 'related_instance_id',
    type: 'varchar',
    length: 8,
    nullable: true,
  })
  relatedInstanceId: string | null;

  @Column({ name: 'server_id', type: 'uuid', nullable: true })
  serverId: string | null;

  @ManyToOne(() => Server, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'server_id' })
  server: Relation<Server> | null;

  /** Who did it, or queued the job whose outcome this is. Null for pushes, the schedule and alerts. */
  @Column({ name: 'actor_id', type: 'uuid', nullable: true })
  actorId: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'actor_id' })
  actor: Relation<User> | null;

  /** Built from names every member can see. Never a secret or log text. */
  @Column({ type: 'varchar', length: 500 })
  message: string;

  /** A dashboard path, for example /teams/<id>/projects/<id>. */
  @Column({ type: 'varchar', length: 300, nullable: true })
  link: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
