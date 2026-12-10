import { cookies } from "next/headers";
import { statusWords } from "@/components/kit/status-pill";
import { UpdatesList } from "@/components/updates-list";
import { serverApi } from "@/lib/api/client";
import { duration, timeAgo } from "@/lib/format";
import { pageOf, totalOf } from "@/lib/paging";
import { requestTime } from "@/lib/request-time";
import { commitOf, triggerWords, upgradeWords } from "@/lib/update";

/** One value of a search parameter. */
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/**
 * An instance's Updates tab: a page of its updates, newest first, searched and
 * filtered by status and trigger on the server; each opens its page and log.
 */
export async function InstanceUpdates({
  teamId,
  instanceId,
  query,
}: {
  teamId: string;
  instanceId: string;
  /** The page's ?page=, ?q=, ?status= and ?trigger=. */
  query: Record<string, string | string[] | undefined>;
}) {
  const { offset, limit } = pageOf(query.page);
  const search = one(query.q)?.trim() || undefined;
  // Only the API's values; anything else lists them all.
  const statuses = Object.keys(statusWords.update) as (keyof typeof statusWords.update)[];
  const status = statuses.find((known) => known === one(query.status));
  const triggers = Object.keys(triggerWords) as (keyof typeof triggerWords)[];
  const trigger = triggers.find((known) => known === one(query.trigger));
  const { data: updates, response } = await serverApi((await cookies()).toString()).GET(
    "/teams/{teamId}/instances/{instanceId}/updates",
    { params: { path: { teamId, instanceId }, query: { limit, offset, q: search, status, trigger } } },
  );
  if (!updates) throw new Error(`GET updates answered ${response.status}`);
  const now = await requestTime();

  return (
    <UpdatesList
      updates={updates.map((update) => ({
        id: update.id,
        href: `/teams/${teamId}/instances/${instanceId}/updates/${update.id}`,
        ...commitOf(update),
        trigger: update.trigger,
        upgrade: upgradeWords(update.upgrade),
        status: update.status,
        queued: timeAgo(update.createdAt, now),
        took: update.startedAt && update.finishedAt ? duration(update.startedAt, update.finishedAt) : null,
      }))}
      total={totalOf(response)}
      searching={search !== undefined || status !== undefined || trigger !== undefined}
    />
  );
}
