// The account the setup project creates on a fresh stack, its first team, and
// its saved login. Every other spec starts as this owner of this team.
export const admin = {
  name: "Ada Admin",
  email: "admin@example.com",
  password: "correct-horse-battery-staple",
};

export const firstTeam = "Ops";

export const adminState = "e2e/.auth/admin.json";

/** A team's page, such as /teams/<id>, and nothing deeper. */
/** Where a team opens: its Projects list. */
export const teamUrl = /\/teams\/[0-9a-f-]{36}\/projects$/;

/** The team part of a URL, `/teams/<id>`, whatever page of the team it shows. */
export const teamPathOf = (url: string) => new URL(url).pathname.match(/^\/teams\/[0-9a-f-]{36}/)![0];
