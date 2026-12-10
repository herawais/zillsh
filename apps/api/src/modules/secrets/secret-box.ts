// Encrypts the secrets Zillsh stores, such as servers' SSH private keys, with
// AES-256-GCM and the key from ZILL_SECRET_KEY. A contract: the api writes it,
// the engine injects it to decrypt (see AGENTS.md, Contracts).
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
} from 'node:crypto';

const VERSION = 'v1';

export class SecretBox {
  /** A key of its own for adminPassword(), derived from the secret key, never the secret key itself. */
  private readonly passwordKey: Buffer;

  constructor(private readonly key: Buffer) {
    if (key.length !== 32) throw new Error('SecretBox needs a 32-byte key');
    this.passwordKey = Buffer.from(
      hkdfSync('sha256', key, Buffer.alloc(0), 'zill admin passwords', 32),
    );
  }

  /**
   * The admin password of the database an update creates (M12): 24 URL-safe
   * characters, the same for the same update id, unguessable without the
   * secret key. So the api can show it once, and the engine can pass it to
   * instance_deploy in vars.json, without it ever being stored, logged or put
   * in a job payload.
   */
  adminPassword(updateId: string): string {
    return createHmac('sha256', this.passwordKey)
      .update(updateId)
      .digest('base64url')
      .slice(0, 24);
  }

  /** Returns "v1.<nonce>.<tag>.<ciphertext>", all base64. */
  encrypt(plaintext: string): string {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce);
    const ciphertext = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    return [VERSION, nonce, cipher.getAuthTag(), ciphertext]
      .map((part) =>
        typeof part === 'string' ? part : part.toString('base64'),
      )
      .join('.');
  }

  /** Throws if the value was changed or encrypted with another key. */
  decrypt(stored: string): string {
    const [version, nonce, tag, ciphertext] = stored.split('.');
    if (version !== VERSION || !nonce || !tag || ciphertext === undefined)
      throw new Error('Not a stored secret');
    const decipher = createDecipheriv(
      'aes-256-gcm',
      this.key,
      Buffer.from(nonce, 'base64'),
    );
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertext, 'base64')),
      decipher.final(),
    ]).toString('utf8');
  }
}
