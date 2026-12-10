// The M12 spec's Roles table, for what concerns instances. Routes that every
// role may use, or that only depend on the role, also say so with TeamRoles;
// the rows that depend on the instance's Production switch are checked here.
import type { Role } from '../teams/roles.js';

export const INSTANCE_ACTIONS = [
  /** See instances, repositories, updates and backups. */
  'see',
  /** Create an instance. */
  'create',
  /** Attach, change, reorder and detach repositories; Update now; copy a database; change the domain; back up. */
  'change',
  /** Switch Production on or off. */
  'production',
  /** Remove an instance. */
  'remove',
  /** Restore a backup into an instance. */
  'restore',
  /** Open a shell. */
  'shell',
  /** See caught mail (only instances that aren't production catch any). */
  'mail',
  /** Save the Odoo configuration and Python requirements, production included. */
  'settings',
  /** See the Odoo configuration in clear; developers see secret-looking values masked. */
  'unmasked',
] as const;
export type InstanceAction = (typeof INSTANCE_ACTIONS)[number];

type Rule = Record<Role, boolean | 'not production'>;

const TABLE: Record<InstanceAction, Rule> = {
  see: { owner: true, admin: true, developer: true },
  create: { owner: true, admin: true, developer: false },
  change: { owner: true, admin: true, developer: false },
  production: { owner: true, admin: false, developer: false },
  remove: { owner: true, admin: 'not production', developer: false },
  restore: { owner: true, admin: false, developer: false },
  shell: { owner: true, admin: true, developer: 'not production' },
  mail: { owner: true, admin: true, developer: true },
  settings: { owner: true, admin: true, developer: false },
  unmasked: { owner: true, admin: true, developer: false },
};

/** Whether `role` may do `action` on an instance with this Production switch. */
export function allowed(
  role: Role,
  action: InstanceAction,
  instance: { production: boolean } = { production: false },
): boolean {
  const rule = TABLE[action][role];
  return rule === 'not production' ? !instance.production : rule;
}

/** The roles that may do `action` on some instance: for TeamRoles. */
export const rolesFor = (action: InstanceAction): Role[] =>
  (Object.keys(TABLE[action]) as Role[]).filter(
    (role) => TABLE[action][role] !== false,
  );
