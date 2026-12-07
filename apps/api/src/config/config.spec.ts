import { loadConfig } from './config.js';

describe('loadConfig', () => {
  const url = 'postgres://zill:secret@db:5432/zill';

  it('reads a valid environment', () => {
    expect(loadConfig({ DATABASE_URL: url, PORT: '4000' })).toEqual({
      port: 4000,
      databaseUrl: url,
      secureCookies: false,
    });
    expect(
      loadConfig({ DATABASE_URL: url, NODE_ENV: 'production' }).secureCookies,
    ).toBe(true);
  });

  it('defaults the port to 3000', () => {
    expect(loadConfig({ DATABASE_URL: url }).port).toBe(3000);
  });

  it('names a missing DATABASE_URL', () => {
    expect(() => loadConfig({})).toThrow('DATABASE_URL is required');
    expect(() => loadConfig({ DATABASE_URL: '' })).toThrow(
      'DATABASE_URL is required',
    );
  });

  it('rejects a non-postgres URL without echoing it', () => {
    const bad = 'mysql://zill:secret@db/zill';
    expect(() => loadConfig({ DATABASE_URL: bad })).toThrow(
      'DATABASE_URL must be a postgres:// URL',
    );
    expect(() => loadConfig({ DATABASE_URL: bad })).not.toThrow(/secret/);
  });

  it('rejects an invalid port', () => {
    expect(() => loadConfig({ DATABASE_URL: url, PORT: '70000' })).toThrow(
      'PORT must be',
    );
  });
});
