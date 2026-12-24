// Login links' keys and tokens (decision 0012, M22), as zillsh_login checks
// them (playbook-contract.md, "Login links"). Pure, so the format is
// unit-tested against T-106's fixed vector.
import {
  generateKeyPairSync,
  type KeyObject,
  randomBytes,
  sign,
} from 'node:crypto';

/** Seconds a link lives. */
export const LINK_LIFETIME = 60;
/** The longest token zillsh_login reads (its MAX_TOKEN). */
export const MAX_TOKEN = 2048;

/** A public key as servers get it: base64 of its raw 32 bytes. */
export const rawPublicKey = (key: KeyObject) =>
  Buffer.from(key.export({ format: 'jwk' }).x as string, 'base64url').toString(
    'base64',
  );

/** A new Ed25519 key: the private key as PKCS #8 PEM, and the public key as servers get it. */
export function newLoginKey(): { privatePem: string; publicKey: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return {
    privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    publicKey: rawPublicKey(publicKey),
  };
}

export interface LoginClaims {
  instanceId: string;
  /** The database it logs in to: `zill_<instance id>` on a server, the recorded one in the cluster. */
  database: string;
  /** The Odoo user's login, exactly as its database holds it. */
  login: string;
  /** Unix seconds, a whole number. */
  expiresAt: number;
  /** 16 to 64 of A-Z a-z 0-9 _ -. */
  nonce: string;
}

/** A link's claims at `now` (ms): it expires 60 s later, and its nonce is 16 random bytes. */
export const newClaims = (
  instanceId: string,
  database: string,
  login: string,
  now = Date.now(),
): LoginClaims => ({
  instanceId,
  database,
  login,
  expiresAt: Math.floor(now / 1000) + LINK_LIFETIME,
  nonce: randomBytes(16).toString('base64url'),
});

/** The payload's exact bytes: compact JSON with i, d, l, e and n, in UTF-8. */
export const loginPayload = (claims: LoginClaims) =>
  Buffer.from(
    JSON.stringify({
      i: claims.instanceId,
      d: claims.database,
      l: claims.login,
      e: claims.expiresAt,
      n: claims.nonce,
    }),
    'utf8',
  );

/**
 * `<payload>.<signature>`, both base64url without padding: Ed25519 over the
 * payload's exact bytes.
 */
export function loginToken(privateKey: KeyObject, claims: LoginClaims) {
  const payload = loginPayload(claims);
  const signature = sign(null, payload, privateKey);
  return `${payload.toString('base64url')}.${signature.toString('base64url')}`;
}
