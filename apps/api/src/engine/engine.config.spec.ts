import { loadEngineConfig } from './engine.config.js';

describe('loadEngineConfig', () => {
  const valid = {
    REDIS_URL: 'redis://redis:6379',
    ZILL_ANSIBLE_DIR: '/ansible',
  };

  it('reads a valid environment, with a 30 minute default timeout', () => {
    expect(loadEngineConfig(valid)).toEqual({
      redis: {
        host: 'redis',
        port: 6379,
        username: undefined,
        password: undefined,
        db: 0,
      },
      ansibleDir: '/ansible',
      playbookTimeoutMs: 1_800_000,
    });
  });

  it('reads credentials, database and timeout', () => {
    const config = loadEngineConfig({
      ...valid,
      REDIS_URL: 'redis://user:p%40ss@cache:6380/2',
      ZILL_PLAYBOOK_TIMEOUT: '60',
    });
    expect(config.redis).toEqual({
      host: 'cache',
      port: 6380,
      username: 'user',
      password: 'p@ss',
      db: 2,
    });
    expect(config.playbookTimeoutMs).toBe(60_000);
  });

  it('names every missing or invalid variable without echoing values', () => {
    expect(() => loadEngineConfig({})).toThrow(
      'REDIS_URL is required; ZILL_ANSIBLE_DIR must be an absolute path',
    );
    const bad = {
      REDIS_URL: 'http://user:secret@x',
      ZILL_ANSIBLE_DIR: '/a',
      ZILL_PLAYBOOK_TIMEOUT: '-1',
    };
    expect(() => loadEngineConfig(bad)).toThrow(
      /REDIS_URL must be a redis:\/\/ URL; ZILL_PLAYBOOK_TIMEOUT/,
    );
    expect(() => loadEngineConfig(bad)).not.toThrow(/secret/);
  });
});
