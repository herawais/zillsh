import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  type Relation,
} from 'typeorm';
import { Server } from '../../modules/servers/entities.js';

/**
 * One reading, every minute: a server's (instanceId null) or an instance's.
 * The engine writes these (T-037); the api reads them (T-038). Kept 7 days.
 */
@Entity('metrics')
@Index(['serverId', 'instanceId', 'at'])
export class Metric {
  @PrimaryGeneratedColumn('increment', { type: 'bigint' })
  id: string;

  @Column({ name: 'server_id' })
  serverId: string;

  @ManyToOne(() => Server, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'server_id' })
  server: Relation<Server>;

  /** No foreign key: readings outlive a removed instance until they expire. */
  @Column({ name: 'instance_id', type: 'varchar', length: 8, nullable: true })
  instanceId: string | null;

  @Column({ type: 'timestamptz' })
  at: Date;

  // Server readings
  @Column({ type: 'real', nullable: true })
  load1: number | null;

  @Column({ name: 'memory_used', type: 'bigint', nullable: true })
  memoryUsed: string | null;

  @Column({ name: 'memory_total', type: 'bigint', nullable: true })
  memoryTotal: string | null;

  @Column({ name: 'disk_used', type: 'bigint', nullable: true })
  diskUsed: string | null;

  @Column({ name: 'disk_total', type: 'bigint', nullable: true })
  diskTotal: string | null;

  /** The server's CPU count, which turns an instance's CPU seconds into a share (M12). */
  @Column({ name: 'cpu_count', type: 'smallint', nullable: true })
  cpuCount: number | null;

  // Instance readings (memoryUsed above holds the instance's memory)
  @Column({ name: 'cpu_seconds', type: 'double precision', nullable: true })
  cpuSeconds: number | null;
}
