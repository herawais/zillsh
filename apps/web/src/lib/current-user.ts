import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { serverApi } from "@/lib/api/client";

/**
 * The logged-in user and their teams, for server components. Reads the request,
 * so call it behind a <Suspense> boundary. Sends a visitor whose session is no
 * longer valid to /login. Asked once per request, however many components call it.
 */
export const getCurrentUser = cache(async () => {
  const { data, response } = await serverApi((await cookies()).toString()).GET("/auth/me");
  if (response.status === 401) redirect("/login");
  if (!data) throw new Error(`GET /auth/me answered ${response.status}`);
  return data;
});

/** One of the user's teams, with their role in it. Not found when they are not a member. */
export async function getTeam(teamId: string) {
  const { teams } = await getCurrentUser();
  return teams.find((team) => team.id === teamId) ?? notFound();
}
