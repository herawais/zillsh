import { createPublicKey, verify } from 'node:crypto';
import { createTestApp, resetDatabase } from '../../../test/app.js';
import { SecretBox } from '../secrets/secret-box.js';
import { LoginKeys } from './login-keys.js';

// Zillsh's one login key, against the test database: made on first need,
// once, however many ask at the same moment.
describe('LoginKeys', () => {
  let ctx: Awaited<ReturnType<typeof createTestApp>>;
  let secrets: SecretBox;
  const rows = () =>
    ctx.dataSource.query(
      'SELECT public_key, private_key FROM login_key',
    ) as Promise<{ public_key: string; private_key: string }[]>;

  beforeAll(async () => {
    ctx = await createTestApp();
    secrets = ctx.app.get(SecretBox, { strict: false });
  });

  beforeEach(() => resetDatabase(ctx.dataSource));

  afterAll(async () => {
    await ctx.app.close();
  });

  it('makes one key when many ask at once, and every one reads it', async () => {
    // Separate instances, as two requests or the engine and the api would be.
    const keys = Array.from(
      { length: 8 },
      () => new LoginKeys(ctx.dataSource, secrets),
    );
    const found = await Promise.all(keys.map((k) => k.publicKey()));
    expect(new Set(found).size).toBe(1);
    const stored = await rows();
    expect(stored).toHaveLength(1);
    expect(stored[0].public_key).toBe(found[0]);
    // Again: the same key, never a new one.
    expect(await keys[0].publicKey()).toBe(found[0]);
    expect(await rows()).toEqual(stored);
  });

  it('keeps the private key encrypted, and signs tokens its public key verifies', async () => {
    const keys = new LoginKeys(ctx.dataSource, secrets);
    const token = await keys.token({
      instanceId: 'k3x9m2pa',
      database: 'zill_k3x9m2pa',
      login: 'admin',
      expiresAt: 1798761600,
      nonce: 'AAECAwQFBgcICQoLDA0ODw',
    });
    const [{ public_key, private_key }] = await rows();
    expect(private_key).toMatch(/^v1\./);
    expect(private_key).not.toContain('PRIVATE KEY');
    expect(secrets.decrypt(private_key)).toMatch(
      /^-----BEGIN PRIVATE KEY-----/,
    );
    const [payload, signature] = token.split('.');
    const publicKey = createPublicKey({
      key: {
        kty: 'OKP',
        crv: 'Ed25519',
        x: Buffer.from(public_key, 'base64').toString('base64url'),
      },
      format: 'jwk',
    });
    expect(
      verify(
        null,
        Buffer.from(payload, 'base64url'),
        publicKey,
        Buffer.from(signature, 'base64url'),
      ),
    ).toBe(true);
  });
});
