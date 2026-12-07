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

  it('needs a 32-byte key', () => {
    expect(() => new SecretBox(randomBytes(16))).toThrow();
  });
});
