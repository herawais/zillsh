import { randomBytes } from 'node:crypto';
import { SecretBox } from './secret-box.js';

describe('SecretBox', () => {
  const box = new SecretBox(randomBytes(32));

  it('decrypts what it encrypted, and never stores the plaintext', () => {
    const stored = box.encrypt('-----BEGIN OPENSSH PRIVATE KEY-----');
    expect(stored).toMatch(/^v1\./);
    expect(stored).not.toContain('PRIVATE KEY');
    expect(box.decrypt(stored)).toBe('-----BEGIN OPENSSH PRIVATE KEY-----');
  });

  it('uses a fresh nonce every time', () => {
    expect(box.encrypt('same')).not.toBe(box.encrypt('same'));
  });

  it('refuses another key and any change to the stored value', () => {
    const stored = box.encrypt('secret');
    expect(() => new SecretBox(randomBytes(32)).decrypt(stored)).toThrow();
    const [v, nonce, tag, data] = stored.split('.');
    const flipped = Buffer.from(data, 'base64');
    flipped[0] ^= 1;
    expect(() =>
      box.decrypt([v, nonce, tag, flipped.toString('base64')].join('.')),
    ).toThrow();
    expect(() => box.decrypt('plain text')).toThrow('Not a stored secret');
  });

  it("derives an update's admin password, the same each time, from its id", () => {
    const id = '0b9d6f0e-6f3c-4c55-9a0e-6f1d2f6c9b11';
    const password = box.adminPassword(id);
    expect(password).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(box.adminPassword(id)).toBe(password);
    expect(box.adminPassword(id.replace('11', '12'))).not.toBe(password);
    // Only someone with ZILL_SECRET_KEY can derive it.
    expect(new SecretBox(randomBytes(32)).adminPassword(id)).not.toBe(password);
  });

  it('needs a 32-byte key', () => {
    expect(() => new SecretBox(randomBytes(16))).toThrow();
  });
});
