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
export const teamUrl = /\/teams\/[0-9a-f-]{36}$/;
