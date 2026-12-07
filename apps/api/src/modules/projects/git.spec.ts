import { GIT_URL, instanceHostname, isBranchName, projectSlug } from './git.js';

describe('git rules', () => {
  it('builds host names from branch and project', () => {
    expect(
      instanceHostname('feature/Login_Page', 'acme-addons', 'zill.test'),
    ).toBe('feature-login-page-acme-addons.zill.test');
    expect(instanceHostname('main', 'acme-addons', 'zill.test')).toBe(
      'main-acme-addons.zill.test',
    );
  });

  it('keeps the first label within 63 characters, and distinct', () => {
    const shared = 'x'.repeat(60);
    const a = instanceHostname(
      `${shared}aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`,
      'acme-addons',
      'zill.test',
    );
    const b = instanceHostname(
      `${shared}bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb`,
      'acme-addons',
      'zill.test',
    );
    for (const name of [a, b])
      expect(name.split('.')[0].length).toBeLessThanOrEqual(63);
    expect(a).not.toBe(b);
    expect(a.split('.')[0].length).toBe(63);
  });

  it('names a branch with no usable characters by its hash', () => {
    expect(instanceHostname('___', 'p', 'zill.test')).toMatch(
      /^branch-[0-9a-f]{6}-p\.zill\.test$/,
    );
  });

  it('accepts real branch names and refuses dangerous ones', () => {
    for (const ok of ['main', 'feature/login', 'release-17.0', 'fix_42'])
      expect(isBranchName(ok)).toBe(true);
    for (const bad of [
      '-x',
      '{{ x }}',
      'a b',
      'a..b',
      'a/',
      'x.lock',
      "a'b",
      '',
      'a//b',
    ])
      expect(isBranchName(bad)).toBe(false);
  });

  it('accepts SSH and HTTPS repository URLs only', () => {
    for (const ok of [
      'git@github.com:acme/addons.git',
      'ssh://git@gitea.example.test:2222/acme/addons.git',
      'https://gitlab.com/acme/addons.git',
      'git@testserver:/srv/git/sample_addons.git',
    ])
      expect(GIT_URL.test(ok)).toBe(true);
    for (const bad of [
      '-oProxyCommand=x@h:p',
      'file:///etc/passwd',
      'http://example.test/x.git',
      'git@github.com:acme/{{ x }}.git',
      "git@host:a'b",
      'ext::sh -c id',
    ])
      expect(GIT_URL.test(bad)).toBe(false);
  });

  it('makes short project slugs', () => {
    expect(projectSlug('Acme Addons!')).toBe('acme-addons');
    expect(projectSlug('x'.repeat(40))).toHaveLength(30);
    expect(projectSlug('!!!')).toBe('project');
  });
});
