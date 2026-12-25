import { submoduleAddress } from './address.js';

// The same pairs as in infra/ansible/tests/test_submodule_ssh.py.
describe('submoduleAddress', () => {
  it.each([
    ['git@github.com:acme/shared.git', 'git@github.com:acme/shared'],
    ['git@github.com:acme/shared.git', 'git@github.com:acme/shared.git/'],
    ['git@github.com:acme/shared.git', 'git@github.com:/acme/shared.git'],
    ['git@github.com:acme/shared.git', 'ssh://git@github.com/acme/shared.git'],
    ['git@github.com:acme/shared.git', 'ssh://git@github.com:22/acme/shared'],
    ['git@GitHub.com:acme/shared.git', 'git@github.com:acme/shared.git'],
    ['ssh://git@h.co:2222/a/b', 'ssh://git@h.co:2222/a/b.git'],
  ])('%s is %s', (one, other) => {
    expect(submoduleAddress(one)).toBe(submoduleAddress(other));
  });

  it.each([
    ['git@github.com:acme/shared.git', 'git@github.com:acme/shared-extra.git'],
    ['git@github.com:acme/shared.git', 'git@github.com:acme/Shared.git'],
    ['git@github.com:acme/shared.git', 'deploy@github.com:acme/shared.git'],
    ['git@github.com:acme/shared.git', 'git@gitlab.com:acme/shared.git'],
    ['git@h.co:a/b', 'ssh://git@h.co:2222/a/b'],
  ])('%s is not %s', (one, other) => {
    expect(submoduleAddress(one)).not.toBe(submoduleAddress(other));
  });
});
