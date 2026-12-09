import { loadConfig } from './config.js';

describe('loadConfig', () => {
  const url = 'postgres://zill:secret@db:5432/zill';
  const key = Buffer.alloc(32, 7).toString('base64');
  const base = {
    DATABASE_URL: url,
    ZILL_SECRET_KEY: key,
    ZILL_PUBLIC_URL: 'https://zill.example.test/',
  };

  it('reads a valid environment', () => {
    expect(loadConfig({ ...base, PORT: '4000' })).toEqual({
      port: 4000,
      databaseUrl: url,
      production: false,
      secureCookies: true,
      secretKey: Buffer.alloc(32, 7),
      publicUrl: 'https://zill.example.test',
      activityRecheckMs: 60_000,
    });
    expect(loadConfig({ ...base, NODE_ENV: 'production' }).production).toBe(
      true,
    );
  });

  it('gives cookies the Secure flag only when ZILL_PUBLIC_URL is https', () => {
    const http = { ...base, ZILL_PUBLIC_URL: 'http://203.0.113.7:3000' };
    expect(loadConfig({ ...http, NODE_ENV: 'production' }).secureCookies).toBe(
      false,
    );
    expect(loadConfig({ ...base, NODE_ENV: 'production' }).secureCookies).toBe(
      true,
    );
  });

  it('reads ZILL_SETUP_TOKEN, and refuses it in production without echoing it', () => {
    const token = 'zill-dev-setup-token';
    expect(loadConfig(base).setupToken).toBeUndefined();
    expect(loadConfig({ ...base, ZILL_SETUP_TOKEN: '' }).setupToken).toBe(
      undefined,
    );
    expect(loadConfig({ ...base, ZILL_SETUP_TOKEN: token }).setupToken).toBe(
      token,
    );
    const production = {
      ...base,
      ZILL_SETUP_TOKEN: token,
      NODE_ENV: 'production',
    };
    expect(() => loadConfig(production)).toThrow(
      'ZILL_SETUP_TOKEN must not be set when NODE_ENV is production',
    );
    expect(() => loadConfig(production)).not.toThrow(token);
  });

  it('reads ACTIVITY_RECHECK_MS', () => {
    expect(
      loadConfig({ ...base, ACTIVITY_RECHECK_MS: '1000' }).activityRecheckMs,
    ).toBe(1000);
    expect(() => loadConfig({ ...base, ACTIVITY_RECHECK_MS: 'soon' })).toThrow(
      'ACTIVITY_RECHECK_MS must be',
    );
  });

  it('defaults the port to 3000', () => {
    expect(loadConfig(base).port).toBe(3000);
  });

  it('names a missing DATABASE_URL', () => {
    expect(() => loadConfig({ ...base, DATABASE_URL: undefined })).toThrow(
      'DATABASE_URL is required',
    );
    expect(() => loadConfig({ ...base, DATABASE_URL: '' })).toThrow(
      'DATABASE_URL is required',
    );
  });

  it('rejects a non-postgres URL without echoing it', () => {
    const bad = 'mysql://zill:secret@db/zill';
    expect(() => loadConfig({ ...base, DATABASE_URL: bad })).toThrow(
      'DATABASE_URL must be a postgres:// URL',
    );
    expect(() => loadConfig({ ...base, DATABASE_URL: bad })).not.toThrow(
      /secret/,
    );
  });

  it('rejects an invalid port', () => {
    expect(() => loadConfig({ ...base, PORT: '70000' })).toThrow(
      'PORT must be',
    );
  });

  it('needs a 32-byte ZILL_SECRET_KEY and never echoes it', () => {
    expect(() =>
      loadConfig({ DATABASE_URL: url, ZILL_PUBLIC_URL: 'http://x' }),
    ).toThrow('ZILL_SECRET_KEY is required');
    const short = Buffer.from('too short').toString('base64');
    expect(() => loadConfig({ ...base, ZILL_SECRET_KEY: short })).toThrow(
      'ZILL_SECRET_KEY must be 32 bytes, base64-encoded',
    );
    expect(() => loadConfig({ ...base, ZILL_SECRET_KEY: short })).not.toThrow(
      short,
    );
  });

  it('needs ZILL_PUBLIC_URL as an http(s) URL', () => {
    expect(() => loadConfig({ ...base, ZILL_PUBLIC_URL: '' })).toThrow(
      'ZILL_PUBLIC_URL is required',
    );
    expect(() =>
      loadConfig({ ...base, ZILL_PUBLIC_URL: 'zill.example.test' }),
    ).toThrow('ZILL_PUBLIC_URL must be an http:// or https:// URL');
  });
});
