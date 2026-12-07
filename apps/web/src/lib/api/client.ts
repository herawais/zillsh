import createClient from "openapi-fetch";
import type { paths } from "./schema";

/**
 * For client components, in effects and event handlers: calls go to this
 * dashboard's own /api, which forwards them to the API with the browser's cookies.
 */
export const api = createClient<paths>({ baseUrl: "/api" });

/**
 * For server components and route handlers: calls go straight to the API on the
 * visitor's behalf. Pass the incoming cookies:
 *
 *   const client = serverApi((await cookies()).toString());
 */
export function serverApi(cookie: string) {
  return createClient<paths>({
    baseUrl: process.env.ZILL_API_URL,
    headers: { cookie },
  });
}

/**
 * The options of a call under /teams/{teamId}, with `teamId` added to its path
 * parameters:
 *
 *   api.PATCH("/teams/{teamId}/members/{userId}", inTeam(teamId, { params: { path: { userId } }, body }))
 *
 * openapi.json does not declare `teamId` on these routes yet (the API reads it in
 * its team guard), so the generated types reject it, while openapi-fetch fills
 * `{teamId}` in the URL all the same. Remove this once the contract declares it.
 */
export function inTeam<const T extends object = Record<never, never>>(
  teamId: string,
  options: T = {} as T,
): NoInfer<T> {
  const { params } = options as { params?: { path?: object } };
  return { ...options, params: { ...params, path: { ...params?.path, teamId } } } as T;
}
