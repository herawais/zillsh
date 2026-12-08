import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { FormSection } from "@/components/kit/form-section";
import { SectionSkeleton } from "@/components/kit/page-skeleton";
import { StorageSettings } from "@/components/storage-settings";
import { serverApi } from "@/lib/api/client";
import { getTeam } from "@/lib/current-user";

export const metadata: Metadata = { title: "Backup storage" };

export default function BackupStoragePage({ params }: PageProps<"/teams/[teamId]/settings/backup-storage">) {
  return (
    <Suspense fallback={<SectionSkeleton />}>
      <BackupStorage params={params} />
    </Suspense>
  );
}

async function BackupStorage({ params }: Pick<PageProps<"/teams/[teamId]/settings/backup-storage">, "params">) {
  const team = await getTeam((await params).teamId);
  // Not found while the team has no backup storage yet.
  const { data: storage = null } = await serverApi((await cookies()).toString()).GET(
    "/teams/{teamId}/backup-storage",
    { params: { path: { teamId: team.id } } },
  );
  if (team.role === "owner") return <StorageSettings teamId={team.id} storage={storage} />;
  return (
    <div className="w-full max-w-[720px]">
      <FormSection title="S3-compatible storage" description="Only owners can change where backups go.">
        <p>
          {storage ? (
            <>
              Backups go to <span className="font-mono">{storage.bucket}</span> at{" "}
              <span className="font-mono">{storage.endpoint}</span>.
            </>
          ) : (
            "No storage is set, so there are no backups yet."
          )}
        </p>
      </FormSection>
    </div>
  );
}
