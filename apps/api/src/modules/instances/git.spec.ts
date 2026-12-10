import { GIT_URL, isBranchName, isHttpsUrl, repositoryName } from './git.js';

describe('git rules', () => {
  it('accepts real branch names and refuses dangerous ones', () => {
    for (const ok of [
      'main',
      'feature/login',
      'release-17.0',
      'fix_42',
      '17.0',
    ])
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
      'https://user:pass@example.test/x.git',
      'git@github.com:acme/{{ x }}.git',
      "git@host:a'b",
      'ext::sh -c id',
    ])
      expect(GIT_URL.test(bad)).toBe(false);
    expect(isHttpsUrl('https://github.com/odoo/odoo.git')).toBe(true);
    expect(isHttpsUrl('git@github.com:odoo/odoo.git')).toBe(false);
  });

  it("names a repository by its URL's path", () => {
    expect(repositoryName('git@github.com:acme/addons.git')).toBe(
      'acme/addons',
    );
    expect(repositoryName('https://github.com/acme/addons')).toBe(
      'acme/addons',
    );
    expect(repositoryName('https://github.com/acme/addons.git/')).toBe(
      'acme/addons',
    );
    expect(
      repositoryName('ssh://git@gitea.example.test:2222/acme/addons.git'),
    ).toBe('acme/addons');
    expect(repositoryName('git@testserver:/srv/git/sample_addons.git')).toBe(
      'srv/git/sample_addons',
    );
  });
});
