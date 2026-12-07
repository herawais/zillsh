// The default for open decision 5. The full table is in docs/tasks/T-008-teams.md.
export const ROLES = ['owner', 'admin', 'developer'] as const;
export type Role = (typeof ROLES)[number];

/** Roles that manage members, invites and servers. */
export const MANAGERS: Role[] = ['owner', 'admin'];
