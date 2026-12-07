import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { serverApi } from "@/lib/api/client";

/**
 * The logged-in user and their teams, for server components. Reads the request,
 * so call it behind a <Suspense> boundary. Sends a visitor whose session is no
 * longer valid to /login.
 */
export async function getCurrentUser() {
  const { data, response } = await serverApi((await cookies()).toString()).GET("/auth/me");
  if (response.status === 401) redirect("/login");
  if (!data) throw new Error(`GET /auth/me answered ${response.status}`);
  return data;
}
