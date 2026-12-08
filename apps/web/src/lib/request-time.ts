import { connection } from "next/server";

/**
 * This request's time, for server components that say "3 min ago". It waits
 * for the request first, as Next.js requires before reading the clock, and
 * the result goes to the client as text, so hydration never disagrees.
 */
export async function requestTime(): Promise<number> {
  await connection();
  return Date.now();
}
