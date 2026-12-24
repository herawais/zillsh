import {
  branchProblem,
  COUNTRY,
  defaultHostname,
  domainProblem,
  INSTANCE_NAME,
  LANGUAGE,
  newAdminPassword,
  newId,
  orderProblem,
  ownHostProblem,
  repositoryChangeQueues,
} from './rules.js';

describe("Zillsh's own host name", () => {
  it('is refused, whatever the port, path or case of ZILL_PUBLIC_URL', () => {
    for (const url of [
      'https://zillsh.example.com',
      'https://Zillsh.Example.com:8443/base',
      'http://zillsh.example.com:3000',
    ])
      expect(ownHostProblem('zillsh.example.com', url)).toBe(
        "zillsh.example.com is Zillsh's own address: no instance can answer there",
      );
  });

  it('leaves every other name alone, its neighbours included', () => {
    for (const name of [
      'staging.example.com',
      'example.com',
      'shop.zillsh.example.com',
      'zillsh.example.com.evil.test',
    ])
      expect(ownHostProblem(name, 'https://zillsh.example.com')).toBeNull();
    expect(
      ownHostProblem('shop.example.com', 'http://localhost:3000'),
    ).toBeNull();
  });
});

describe('instance names', () => {
  it('takes 2 to 32 lowercase letters, digits and -, a letter first, not - last', () => {
    for (const ok of ['shop', 'ab', 'shop-staging', 'a1', 'x'.repeat(32)])
      expect(INSTANCE_NAME.test(ok)).toBe(true);
    for (const bad of [
      'a',
      'x'.repeat(33),
      '1shop',
      '-shop',
      'shop-',
      'Shop',
      'shop_1',
      'shop.1',
      'shop 1',
      '{{x}}',
      '',
    ])
      expect(INSTANCE_NAME.test(bad)).toBe(false);
  });
});

describe('domains', () => {
  it('takes lower-case host names of two labels or more', () => {
    for (const ok of [
      'shop.example.com',
      'example.com',
      'a-b.c-d.example.co.uk',
      `${'a'.repeat(63)}.example.com`,
    ])
      expect(domainProblem(ok)).toBeNull();
  });

  it('refuses everything else', () => {
    for (const bad of [
      'localhost',
      'Shop.example.com',
      'shop..example.com',
      '-shop.example.com',
      'shop-.example.com',
      'shop.example.com.',
      '.example.com',
      'shop_1.example.com',
      'shop.example.com/x',
      'shop.example.com:8069',
      '10.0.0.1',
      '{{x}}.example.com',
      `${'a'.repeat(64)}.example.com`,
      `${'a.'.repeat(127)}com`,
      '',
    ])
      expect(domainProblem(bad)).toMatch(/domain must be/);
  });

  it('gives an instance without a domain <name>.<base domain>', () => {
    expect(defaultHostname('shop', 'zill.test')).toBe('shop.zill.test');
  });
});

describe('language and country', () => {
  it('takes Odoo language codes and two-letter countries, or none', () => {
    for (const ok of [
      'en_US',
      'fr_BE',
      'es_419',
      'sr@latin',
      'sr_RS@latin',
      'fil',
    ])
      expect(LANGUAGE.test(ok)).toBe(true);
    for (const bad of ['', 'EN_us', 'en-US', 'en_US;', 'english'])
      expect(LANGUAGE.test(bad)).toBe(false);
    for (const ok of ['', 'BE', 'be']) expect(COUNTRY.test(ok)).toBe(true);
    for (const bad of ['B', 'BEL', 'B1']) expect(COUNTRY.test(bad)).toBe(false);
  });
});

describe('the Enterprise repository', () => {
  it("must track the instance's Odoo version", () => {
    expect(branchProblem('enterprise', '17.0', '17.0')).toBeNull();
    expect(branchProblem('enterprise', 'main', '17.0')).toMatch(/17\.0/);
    expect(branchProblem('enterprise', '18.0', '17.0')).toMatch(/17\.0/);
  });

  it('leaves Addons repositories on any branch', () => {
    expect(branchProblem('addons', 'main', '17.0')).toBeNull();
    expect(branchProblem('addons', '16.0', '17.0')).toBeNull();
  });
});

describe('the order of Addons repositories', () => {
  const addons = ['r1aaaaaa', 'r2bbbbbb', 'r3cccccc'];

  it('takes every Addons repository once, in any order', () => {
    expect(
      orderProblem(addons, ['r3cccccc', 'r1aaaaaa', 'r2bbbbbb']),
    ).toBeNull();
    expect(orderProblem([], [])).toBeNull();
  });

  it('refuses a missing, repeated or foreign id', () => {
    expect(orderProblem(addons, ['r1aaaaaa', 'r2bbbbbb'])).toMatch(/every/);
    expect(orderProblem(addons, ['r1aaaaaa', 'r1aaaaaa', 'r3cccccc'])).toMatch(
      /twice/,
    );
    expect(
      orderProblem(addons, ['r1aaaaaa', 'r2bbbbbb', 'r3cccccc', 'other123']),
    ).toMatch(/not an Addons repository/);
    expect(orderProblem(addons, ['r1aaaaaa', 'r2bbbbbb', 'enterpr1'])).toMatch(
      /not an Addons repository/,
    );
  });
});

describe('ids', () => {
  it('are 8 lowercase letters and digits', () => {
    for (let i = 0; i < 50; i++) expect(newId()).toMatch(/^[a-z0-9]{8}$/);
  });

  it('makes admin passwords of 24 URL-safe characters, never the same twice', () => {
    const passwords = Array.from({ length: 50 }, newAdminPassword);
    for (const p of passwords) expect(p).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(new Set(passwords).size).toBe(50);
  });
});

describe('changing a repository', () => {
  it('queues an update for a new branch only once the repository was deployed', () => {
    const deployed = { deployedCommit: 'a'.repeat(40) };
    const never = { deployedCommit: null };
    expect(repositoryChangeQueues(deployed, true)).toBe(true);
    // Never deployed: like attaching, nothing is queued.
    expect(repositoryChangeQueues(never, true)).toBe(false);
    // An instance whose database no update created yet only stores the change.
    expect(repositoryChangeQueues(deployed, false)).toBe(false);
    expect(repositoryChangeQueues(never, false)).toBe(false);
  });
});
