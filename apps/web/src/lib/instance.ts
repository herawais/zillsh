import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { serverApi } from "@/lib/api/client";

/**
 * An instance of the project in the URL, with its header data (T-042), for
 * server components. Not found outside the team, or under another project.
 * Asked once per request, so the record's layout and its tab share one call.
 */
export const getInstance = cache(async (teamId: string, projectId: string, instanceId: string) => {
  const { data, response } = await serverApi((await cookies()).toString()).GET(
    "/teams/{teamId}/instances/{instanceId}",
    { params: { path: { teamId, instanceId } } },
  );
  if (response.status === 400 || response.status === 404) notFound();
  if (!data) throw new Error(`GET instance answered ${response.status}`);
  if (data.projectId !== projectId) notFound();
  return data;
});
