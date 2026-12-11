import type { components } from "@/lib/api/schema";

export type Role = components["schemas"]["RoleDto"]["role"];

// The role tables of T-008 and the M12 spec's Roles, so the dashboard offers only
// what the API allows. The API stays the authority and its refusals are shown.
// Every member sees the team's instances, repositories, updates and backups.

/** The roles `me` may give, in an invite or a role change. */
export function grantableRoles(me: Role): Role[] {
  if (me === "owner") return ["owner", "admin", "developer"];
  if (me === "admin") return ["admin", "developer"];
  return [];
}

/** Whether `me` may change the role of, or remove, another member whose role is `target`. */
export function canManage(me: Role, target: Role): boolean {
  return me === "owner" || (me === "admin" && target !== "owner");
}

/** Whether `me` may add, bootstrap and delete servers. Everyone in the team sees them. */
export function canManageServers(me: Role): boolean {
  return me !== "developer";
}

/**
 * Whether `me` may create instances, attach, change, reorder and detach their
 * repositories, Update now, copy a database into one and change its domain.
 */
export function canManageInstances(me: Role): boolean {
  return me !== "developer";
}

/** Whether `me` may switch an instance's Production on or off. */
export function canSwitchProduction(me: Role): boolean {
  return me === "owner";
}

/** Whether `me` may remove an instance: owners any, admins all but production. */
export function canRemoveInstance(me: Role, production: boolean): boolean {
  return me === "owner" || (me === "admin" && !production);
}

/**
 * Whether `me` may change an instance's odoo.conf and requirements.txt, on
 * production too. Developers read them, with secret-looking values masked.
 */
export function canChangeSettings(me: Role): boolean {
  return me !== "developer";
}

/** Whether `me` may back an instance up, and download its backups (T-030). */
export function canBackUp(me: Role): boolean {
  return me !== "developer";
}

/** Whether `me` may restore a backup into an instance (T-030). */
export function canRestore(me: Role): boolean {
  return me === "owner";
}

/** Whether `me` may open a shell on an instance: developers only off production. */
export function canOpenShell(me: Role, production: boolean): boolean {
  return me !== "developer" || !production;
}

/** Whether `me` may see the team's destinations: names, types, URL hints, events and last results (M14). */
export function canSeeDestinations(me: Role): boolean {
  return me !== "developer";
}

/** Whether `me` may add, edit, test and delete the team's destinations. */
export function canManageDestinations(me: Role): boolean {
  return me === "owner";
}

/** "an admin", "a developer": for sentences like "You are invited as an admin". */
export function withArticle(role: Role): string {
  return `${role === "owner" || role === "admin" ? "an" : "a"} ${role}`;
}
