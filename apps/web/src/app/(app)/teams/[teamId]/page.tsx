import { Suspense } from "react";
import { PageHeader } from "@/components/kit/page-header";
import { PageSkeleton } from "@/components/kit/page-skeleton";
import { getTeam } from "@/lib/current-user";
import { withArticle } from "@/lib/roles";

export default function TeamPage({ params }: PageProps<"/teams/[teamId]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Team params={params} />
    </Suspense>
  );
}

async function Team({ params }: Pick<PageProps<"/teams/[teamId]">, "params">) {
  const team = await getTeam((await params).teamId);
  return (
    <PageHeader
      breadcrumb={[]}
      title={team.name}
      meta={`You are ${withArticle(team.role)} of this team. Its servers and projects will appear here.`}
    />
  );
}
