import type { Role } from '../teams/roles.js';
import { allowed, INSTANCE_ACTIONS, rolesFor } from './permissions.js';

// The spec's Roles table, row by row: [owner, admin, developer], each for an
// instance that is not production, then one that is.
const TABLE = {
  see: [
    [true, true, true],
    [true, true, true],
  ],
  create: [
    [true, true, false],
    [true, true, false],
  ],
  change: [
    [true, true, false],
    [true, true, false],
  ],
  production: [
    [true, false, false],
    [true, false, false],
  ],
  remove: [
    [true, true, false],
    [true, false, false],
  ],
  restore: [
    [true, false, false],
    [true, false, false],
  ],
  shell: [
    [true, true, true],
    [true, true, false],
  ],
  mail: [
    [true, true, true],
    [true, true, true],
  ],
  settings: [
    [true, true, false],
    [true, true, false],
  ],
  unmasked: [
    [true, true, false],
    [true, true, false],
  ],
} as const;
const ROLES: Role[] = ['owner', 'admin', 'developer'];

describe('the Roles table', () => {
  it('covers every action', () => {
    expect(Object.keys(TABLE).sort()).toEqual([...INSTANCE_ACTIONS].sort());
  });

  for (const action of INSTANCE_ACTIONS)
    it(`${action}`, () => {
      const [off, on] = TABLE[action];
      ROLES.forEach((role, i) => {
        expect(allowed(role, action, { production: false })).toBe(off[i]);
        expect(allowed(role, action, { production: true })).toBe(on[i]);
      });
    });

  it('lists the roles a route lets through before the instance is known', () => {
    expect(rolesFor('change')).toEqual(['owner', 'admin']);
    expect(rolesFor('remove')).toEqual(['owner', 'admin']);
    expect(rolesFor('production')).toEqual(['owner']);
    expect(rolesFor('shell')).toEqual(['owner', 'admin', 'developer']);
    expect(rolesFor('settings')).toEqual(['owner', 'admin']);
  });
});
