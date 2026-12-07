import { redirect } from "next/navigation";
import { Suspense } from "react";
import { CreateTeamForm } from "@/components/create-team-form";
import { Skeleton } from "@/components/ui/skeleton";
import { getCurrentUser } from "@/lib/current-user";

export default function Home() {
  return (
    <Suspense fallback={<Skeleton className="h-48 max-w-md" />}>
      <FirstTeam />
    </Suspense>
  );
}

// Opens the user's first team, or asks for one when they have none.
async function FirstTeam() {
  const { teams } = await getCurrentUser();
  if (teams.length > 0) redirect(`/teams/${teams[0].id}`);
  return (
    <CreateTeamForm
      title="Create your first team"
      description="Servers and projects belong to a team. You can invite others to it later."
    />
  );
}
