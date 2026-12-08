/** Remembers the team used last, so that / opens it. Holds a team id, never a secret. */
export const LAST_TEAM_COOKIE = "zill_team";

/** Remembers `teamId` as the team used last, for a year. Runs in the browser. */
export function rememberTeam(teamId: string) {
  const secure = window.location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${LAST_TEAM_COOKIE}=${encodeURIComponent(teamId)}; path=/; max-age=31536000; samesite=lax${secure}`;
}
