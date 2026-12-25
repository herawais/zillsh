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
import { Team } from '../teams/entities.js';

/**
 * A key that reads one private repository, for the attached repositories that
 * have it as a submodule and chose this key (decision 0018).
 */
@Entity('submodule_keys')
@Index(['teamId', 'address'], { unique: true })
export class SubmoduleKey {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'team_id' })
  teamId: string;

  @ManyToOne(() => Team, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'team_id' })
  team: Relation<Team>;

  /** SSH, as it was given. */
  @Column({ type: 'varchar', length: 300 })
  url: string;

  /** The repository it is, however its URL is written: submoduleAddress(url). */
  @Column({ type: 'varchar', length: 310 })
  address: string;

  @Column({ name: 'public_key' })
  publicKey: string;

  /** Encrypted with SecretBox. Never returned by the API. */
  @Column({ name: 'private_key', type: 'text' })
  privateKey: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
