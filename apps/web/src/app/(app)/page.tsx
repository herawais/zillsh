import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/kit/page-skeleton";
import { NewTeam } from "@/components/new-team";
import { getCurrentUser } from "@/lib/current-user";
import { LAST_TEAM_COOKIE } from "@/lib/last-team";

export default function Home() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <LastTeam />
    </Suspense>
  );
}

// Opens the team used last, which the team switcher remembers, or else the first
// team; someone in none is asked to create one. The teams list is /teams.
async function LastTeam() {
  const [{ teams }, jar] = await Promise.all([getCurrentUser(), cookies()]);
  const last = jar.get(LAST_TEAM_COOKIE)?.value;
  const team = teams.find(({ id }) => id === last) ?? teams[0];
  if (team) redirect(`/teams/${team.id}`);
  return <NewTeam first />;
}
