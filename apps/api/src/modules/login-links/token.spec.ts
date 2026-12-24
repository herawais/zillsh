import { createPrivateKey, createPublicKey, verify } from 'node:crypto';
import {
  LINK_LIFETIME,
  loginPayload,
  loginToken,
  newClaims,
  newLoginKey,
  rawPublicKey,
} from './token.js';

// T-106's fixed vector (docs/tasks/T-106-ansible-zillsh-login-module.md, and
// infra/ansible/tests/test_zillsh_login.py). FOR TESTS ONLY: the seed is
// bytes 0 to 31, so this key must never sign anything real.
const SEED = Buffer.from(Array.from({ length: 32 }, (_, i) => i));
const VECTOR_KEY = createPrivateKey({
  // PKCS #8 for an Ed25519 seed: a fixed 16-byte prefix, then the seed.
  key: Buffer.concat([
    Buffer.from('302e020100300506032b657004220420', 'hex'),
    SEED,
  ]),
  format: 'der',
  type: 'pkcs8',
});
const VECTOR_PUBLIC = 'A6EHv/POEL4dcN0Y50vAmWfk1jCbpQ1fHdyGZBJVMbg=';
const VECTOR_PAYLOAD =
  '{"i":"k3x9m2pa","d":"zill_k3x9m2pa","l":"admin","e":1798761600,"n":"AAECAwQFBgcICQoLDA0ODw"}';
const VECTOR_TOKEN =
  'eyJpIjoiazN4OW0ycGEiLCJkIjoiemlsbF9rM3g5bTJwYSIsImwiOiJhZG1pbiIsImUiOjE3OTg3NjE2MDAsIm4iOiJBQUVDQXdRRkJnY0lDUW9MREEwT0R3In0.H8awSuYkxgmdyeTOgy40GLPO0tBKtyH1AJvoxdDXDDYLlSssAFrgx_hmCpUppH4MqJcnpUn15jEB1nHa7YzJAQ';
const VECTOR_CLAIMS = {
  instanceId: 'k3x9m2pa',
  database: 'zill_k3x9m2pa',
  login: 'admin',
  expiresAt: 1798761600,
  nonce: 'AAECAwQFBgcICQoLDA0ODw',
};

const decode = (part: string) => Buffer.from(part, 'base64url');

describe('login tokens', () => {
  it("signs T-106's vector to exactly its token", () => {
    expect(rawPublicKey(createPublicKey(VECTOR_KEY))).toBe(VECTOR_PUBLIC);
    expect(loginPayload(VECTOR_CLAIMS).toString('utf8')).toBe(VECTOR_PAYLOAD);
    expect(loginToken(VECTOR_KEY, VECTOR_CLAIMS)).toBe(VECTOR_TOKEN);
  });

  it('writes any login as JSON, in UTF-8, the signature over those exact bytes', () => {
    const login = 'o\'brien "x"\n\tü,;|.@é  ';
    const token = loginToken(VECTOR_KEY, { ...VECTOR_CLAIMS, login });
    const [payload, signature] = token.split('.');
    // base64url without padding: only the alphabet zillsh_login reads.
    expect(token).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(JSON.parse(decode(payload).toString('utf8'))).toEqual({
      i: 'k3x9m2pa',
      d: 'zill_k3x9m2pa',
      l: login,
      e: 1798761600,
      n: 'AAECAwQFBgcICQoLDA0ODw',
    });
    expect(decode(signature)).toHaveLength(64);
    expect(
      verify(
        null,
        decode(payload),
        createPublicKey(VECTOR_KEY),
        decode(signature),
      ),
    ).toBe(true);
  });

  it('makes claims that expire 60 s from now, with a fresh 16-byte nonce', () => {
    const now = Date.UTC(2026, 11, 17, 12, 0, 0, 750);
    const a = newClaims('k3x9m2pa', 'zill_k3x9m2pa', 'admin', now);
    const b = newClaims('k3x9m2pa', 'zill_k3x9m2pa', 'admin', now);
    expect(a.expiresAt).toBe(Math.floor(now / 1000) + LINK_LIFETIME);
    expect(LINK_LIFETIME).toBe(60);
    expect(a.nonce).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(decode(a.nonce)).toHaveLength(16);
    expect(a.nonce).not.toBe(b.nonce);
  });

  it('makes a new key whose public half verifies its signatures', () => {
    const { privatePem, publicKey } = newLoginKey();
    expect(privatePem).toMatch(/^-----BEGIN PRIVATE KEY-----\n/);
    // The form the playbooks check: base64 of 32 bytes, 44 characters.
    expect(publicKey).toMatch(/^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/);
    const key = createPrivateKey(privatePem);
    const [payload, signature] = loginToken(key, VECTOR_CLAIMS).split('.');
    const raw = Buffer.from(publicKey, 'base64');
    expect(raw).toHaveLength(32);
    const verifier = createPublicKey({
      key: { kty: 'OKP', crv: 'Ed25519', x: raw.toString('base64url') },
      format: 'jwk',
    });
    expect(verify(null, decode(payload), verifier, decode(signature))).toBe(
      true,
    );
    expect(newLoginKey().publicKey).not.toBe(publicKey);
  });
});
