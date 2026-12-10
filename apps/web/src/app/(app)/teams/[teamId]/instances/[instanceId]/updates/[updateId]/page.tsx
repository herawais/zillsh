import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { SectionSkeleton } from "@/components/kit/page-skeleton";
import { UpdateView } from "@/components/update-view";
import { serverApi } from "@/lib/api/client";

export const metadata: Metadata = { title: "Update" };

type Props = Pick<PageProps<"/teams/[teamId]/instances/[instanceId]/updates/[updateId]">, "params">;

// An update's commits, upgrade and live log, under the instance's Updates tab.
export default function UpdatePage({ params }: Props) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <Update params={params} />
    </Suspense>
  );
}

async function Update({ params }: Props) {
  const { teamId, instanceId, updateId } = await params;
  const client = serverApi((await cookies()).toString());
  const { data: update, response } = await client.GET("/teams/{teamId}/instances/{instanceId}/updates/{updateId}", {
    params: { path: { teamId, instanceId, updateId }, query: { logOffset: 0 } },
  });
  if (!update) {
    if ([400, 404].includes(response.status)) notFound();
    throw new Error(`GET update answered ${response.status}`);
  }
  // The instance a copy came from, by name; it may have been removed since.
  const source = update.copyFromId
    ? (await client.GET("/teams/{teamId}/instances/{instanceId}", {
        params: { path: { teamId, instanceId: update.copyFromId } },
      })).data
    : undefined;

  return <UpdateView teamId={teamId} initialUpdate={update} copiedFrom={source?.name} />;
}
