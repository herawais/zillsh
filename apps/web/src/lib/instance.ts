import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { serverApi } from "@/lib/api/client";

/**
 * An instance of the team in the URL, with what its record shows, for server
 * components. Not found outside the team. Asked once per request, so the
 * record's layout and its tab share one call. Reads the request: call it behind
 * <Suspense>.
 */
export const getInstance = cache(async (teamId: string, instanceId: string) => {
  const { data, response } = await serverApi((await cookies()).toString()).GET(
    "/teams/{teamId}/instances/{instanceId}",
    { params: { path: { teamId, instanceId } } },
  );
  if (response.status === 400 || response.status === 404) notFound();
  if (!data) throw new Error(`GET instance answered ${response.status}`);
  return data;
});
