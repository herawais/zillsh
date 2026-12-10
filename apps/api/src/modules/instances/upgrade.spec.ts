import { toUpgrade, upgradeProblem } from './upgrade.js';

describe('the upgrade choice', () => {
  it('takes none, all or a list of module names', () => {
    for (const ok of ['none', 'all', [], ['sale_custom'], ['Mod_1', 'web']])
      expect(upgradeProblem(ok)).toBeNull();
  });

  it('refuses anything else', () => {
    expect(upgradeProblem('some')).toMatch(/"none", "all"/);
    expect(upgradeProblem(3)).toMatch(/"none", "all"/);
    expect(upgradeProblem(['sale-custom'])).toMatch(/module names/);
    expect(upgradeProblem(['{{ x }}'])).toMatch(/module names/);
    expect(upgradeProblem(['-u'])).toMatch(/module names/);
    expect(upgradeProblem([''])).toMatch(/module names/);
    expect(upgradeProblem([1])).toMatch(/module names/);
    expect(upgradeProblem(Array(201).fill('m'))).toMatch(/at most 200/);
  });

  it('defaults, drops repeats, and upgrades nothing for an empty list', () => {
    expect(toUpgrade(undefined, 'none')).toBe('none');
    expect(toUpgrade(undefined, 'all')).toBe('all');
    expect(toUpgrade('all', 'none')).toBe('all');
    expect(toUpgrade(['a', 'b', 'a'], 'none')).toEqual(['a', 'b']);
    expect(toUpgrade([], 'all')).toBe('none');
  });
});
