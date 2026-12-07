import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { getTeam } from "@/lib/current-user";
import { withArticle } from "@/lib/roles";

export default function TeamPage({ params }: PageProps<"/teams/[teamId]">) {
  return (
    <Suspense fallback={<Skeleton className="h-16 max-w-md" />}>
      <Team params={params} />
    </Suspense>
  );
}

async function Team({ params }: Pick<PageProps<"/teams/[teamId]">, "params">) {
  const team = await getTeam((await params).teamId);
  return (
    <div className="space-y-2">
      <h1 className="text-2xl font-semibold tracking-tight">{team.name}</h1>
      <p className="text-muted-foreground">
        You are {withArticle(team.role)} of this team. Its servers and projects will appear here.
      </p>
    </div>
  );
}
