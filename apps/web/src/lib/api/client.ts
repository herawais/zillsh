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
