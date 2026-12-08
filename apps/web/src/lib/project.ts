import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { serverApi } from "@/lib/api/client";

/**
 * A project of the team, with its branches, for server components: the record's
 * layout and its tabs ask for it, and it is fetched once per request. Not found
 * when it is not in the team. Reads the request, so call it behind <Suspense>.
 */
export const getProject = cache(async (teamId: string, projectId: string) => {
  const { data, response } = await serverApi((await cookies()).toString()).GET(
    "/teams/{teamId}/projects/{projectId}",
    { params: { path: { teamId, projectId } } },
  );
  if (response.status === 400 || response.status === 404) notFound();
  if (!data) throw new Error(`GET project answered ${response.status}`);
  return data;
});

/** The name of one of the team's servers, once per request. */
export const getServerName = cache(async (teamId: string, serverId: string) => {
  const { data } = await serverApi((await cookies()).toString()).GET("/teams/{teamId}/servers/{serverId}", {
    params: { path: { teamId, serverId } },
  });
  return data?.name ?? "an unknown server";
});
