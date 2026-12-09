import { Column, CreateDateColumn, Entity, PrimaryColumn } from 'typeorm';

/** The one-time token that creates the first account (decision 0002). */
@Entity('setup_tokens')
export class SetupToken {
  /** SHA-256 of the token. The token itself is never stored. */
  @PrimaryColumn({ name: 'token_hash' })
  tokenHash: string;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt: Date;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
