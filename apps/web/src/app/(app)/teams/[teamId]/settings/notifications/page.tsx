import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { SectionSkeleton } from "@/components/kit/page-skeleton";
import { NotificationSettings } from "@/components/notification-settings";
import { serverApi } from "@/lib/api/client";
import { getTeam } from "@/lib/current-user";
import { requestTime } from "@/lib/request-time";
import { canSeeDestinations } from "@/lib/roles";

export const metadata: Metadata = { title: "Notifications" };

type Props = Pick<PageProps<"/teams/[teamId]/settings/notifications">, "params">;

export default function NotificationsPage({ params }: Props) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <Notifications params={params} />
    </Suspense>
  );
}

async function Notifications({ params }: Props) {
  const team = await getTeam((await params).teamId);
  if (!canSeeDestinations(team.role)) {
    return <NotificationSettings teamId={team.id} role={team.role} destinations={null} now={0} />;
  }
  const [destinations, now] = await Promise.all([
    serverApi((await cookies()).toString()).GET("/teams/{teamId}/destinations", {
      params: { path: { teamId: team.id } },
    }),
    requestTime(),
  ]);
  if (!destinations.data) throw new Error(`GET destinations answered ${destinations.response.status}`);
  return <NotificationSettings teamId={team.id} role={team.role} destinations={destinations.data} now={now} />;
}
