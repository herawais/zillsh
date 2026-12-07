import type { components } from "@/lib/api/schema";

export type Role = components["schemas"]["RoleDto"]["role"];

// The role table of T-008, so the dashboard offers only what the API allows.
// The API stays the authority and its refusals are shown.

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

/** Whether `me` may create projects and deploy branches. Everyone in the team sees them. */
export function canManageProjects(me: Role): boolean {
  return me !== "developer";
}

/** Whether `me` may open a shell on the instance of a branch in `stage` (T-035). */
export function canOpenShell(me: Role, stage: components["schemas"]["BranchDto"]["stage"]): boolean {
  return me !== "developer" || stage !== "production";
}

/** "an admin", "a developer": for sentences like "You are invited as an admin". */
export function withArticle(role: Role): string {
  return `${role === "owner" || role === "admin" ? "an" : "a"} ${role}`;
}
