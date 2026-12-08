import type { Metadata } from "next";
import { Suspense } from "react";
import { FormSection } from "@/components/kit/form-section";
import { SectionSkeleton } from "@/components/kit/page-skeleton";
import { WebhookSettings } from "@/components/webhook-settings";
import { getTeam } from "@/lib/current-user";

export const metadata: Metadata = { title: "Notifications" };

export default function NotificationsPage({ params }: PageProps<"/teams/[teamId]/settings/notifications">) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <Notifications params={params} />
    </Suspense>
  );
}

async function Notifications({ params }: Pick<PageProps<"/teams/[teamId]/settings/notifications">, "params">) {
  const team = await getTeam((await params).teamId);
  if (team.role === "owner") return <WebhookSettings teamId={team.id} url={team.webhookUrl} />;
  return (
    <div className="w-full max-w-[720px]">
      <FormSection title="Webhook" description="Only owners can change where notifications are sent.">
        {/* The API shows the webhook's URL to owners and admins only: it is often a secret itself. */}
        <p>
          {team.role === "developer" ? (
            "The bell at the top shows this team's notifications."
          ) : team.webhookUrl ? (
            <>
              Notifications are also posted to <span className="font-mono">{team.webhookUrl}</span>.
            </>
          ) : (
            "No webhook is set: notifications show in the dashboard only."
          )}
        </p>
      </FormSection>
    </div>
  );
}
