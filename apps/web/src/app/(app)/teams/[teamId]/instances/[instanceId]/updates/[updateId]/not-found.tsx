"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { PageMessage } from "@/components/kit/empty-state";

// Inside the instance's record, whose bar, header and tabs stay: only the update is missing.
export default function UpdateNotFound() {
  const { teamId, instanceId } = useParams<{ teamId: string; instanceId: string }>();
  return (
    <PageMessage>
      <p>
        This update does not exist on this instance.{" "}
        <Link href={`/teams/${teamId}/instances/${instanceId}/updates`} className="font-medium text-primary hover:underline">
          Open its updates
        </Link>
      </p>
    </PageMessage>
  );
}
